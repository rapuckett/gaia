// Copyright(C) 2026 Advanced Micro Devices, Inc. All rights reserved.
// SPDX-License-Identifier: MIT

import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { fireEvent, render, screen, waitFor } from '@testing-library/react-native';
import { readFileSync } from 'fs';
import { join } from 'path';
import type { ReactNode } from 'react';
import { Platform } from 'react-native';
import { SafeAreaProvider } from 'react-native-safe-area-context';

import { keepTogether } from '@webui/i18n/registry';

import { GaiaApiError } from '@/api/errors';
import type { GaiaClient } from '@/api/client.types';
import { GaiaClientProvider } from '@/data';
import { FakeSpeech } from '@/features/voice/fakeSpeech';
import { SpeechOverride } from '@/features/voice/speech';
import { useVoicePrefs } from '@/features/voice/voicePrefs';
import { translator } from '@/i18n/useT';
import { ThemeProvider } from '@/ui';

import { SETTINGS_SCENES, settingsSceneClient } from '../devScenes';
import Voice from './Voice';

jest.mock('expo-constants', () => ({ __esModule: true, default: { expoConfig: { version: 'test' } } }));

const describeNative = Platform.OS === 'web' ? describe.skip : describe;
const t = translator('en');

const PC_SPEECH_CALLS = ['getVoiceStatus', 'downloadVoiceModel', 'speak', 'getSpeechModel'] as const;

const mount = async (scene: string, override: Partial<GaiaClient> = {}, speech: FakeSpeech = new FakeSpeech(), os: 'ios' | 'android' = 'ios') => {
    const client = Object.assign(settingsSceneClient(SETTINGS_SCENES[scene]), override);
    const calls: { name: string; args: unknown[] }[] = [];
    for (const name of [...PC_SPEECH_CALLS, 'updateVoiceSettings', 'updateSpeechSettings'] as const) {
        const real = client[name] as (...args: unknown[]) => unknown;
        (client as unknown as Record<string, unknown>)[name] = (...args: unknown[]) => {
            calls.push({ name, args });
            return real.apply(client, args);
        };
    }
    const queryClient = new QueryClient({ defaultOptions: { queries: { retry: false, gcTime: Infinity } } });
    const wrapper = ({ children }: { children: ReactNode }) => (
        <QueryClientProvider client={queryClient}>
            <GaiaClientProvider client={client}>
                <SafeAreaProvider initialMetrics={{ frame: { x: 0, y: 0, width: 390, height: 800 }, insets: { top: 0, left: 0, right: 0, bottom: 0 } }}>
                    <SpeechOverride.Provider value={{ speech, os }}>
                        <ThemeProvider>{children}</ThemeProvider>
                    </SpeechOverride.Provider>
                </SafeAreaProvider>
            </GaiaClientProvider>
        </QueryClientProvider>
    );
    await render(<Voice />, { wrapper });
    await screen.findByTestId('voice-wake-word');
    return { client, calls, speech, queryClient };
};

afterEach(() => {
    useVoicePrefs.setState({ language: null, voiceId: null, autoSend: true, talkBack: true });
});

describeNative('Settings > Voice', () => {
    it('saves a change to the PC and shows the saved value', async () => {
        const { client } = await mount('voice-settings');
        await fireEvent.press(screen.getByTestId('voice-wake-word'));
        await waitFor(async () => expect((await client.getVoiceSettings()).wake_word).toBe(false));
        await fireEvent.press(await screen.findByText(t.bare('voice.settings.pushToTalk')));
        await waitFor(async () => expect((await client.getVoiceSettings()).turn_taking).toBe('push_to_talk'));
    });

    it('Send when I stop talking is on by default, kept on the phone, and turns off', async () => {
        const { calls, queryClient } = await mount('voice-settings');
        const row = await screen.findByTestId('voice-auto-send');
        expect(screen.getByText(t('mobileApp.dictation.autoSend'))).toBeTruthy();
        expect(screen.getByText(t('mobileApp.dictation.autoSend.help'))).toBeTruthy();
        expect(useVoicePrefs.getState().autoSend).toBe(true);
        await fireEvent.press(row);
        expect(useVoicePrefs.getState().autoSend).toBe(false);
        expect(calls.filter((c) => c.name === 'updateVoiceSettings')).toEqual([]);
        queryClient.clear();
    });

    it('Hands-free holds both switches, and Read replies aloud when I speak is on by default and turns off on the phone', async () => {
        const { calls, queryClient } = await mount('voice-settings');
        // The turn-taking choice is also named Hands-free, so the group title is the second.
        expect((await screen.findAllByText(t('mobileApp.voice.handsFree'))).length).toBeGreaterThan(1);
        expect(screen.getByTestId('voice-auto-send')).toBeTruthy();
        expect(screen.getByText(t('mobileApp.voice.talkBack.help'))).toBeTruthy();
        expect(useVoicePrefs.getState().talkBack).toBe(true);
        await fireEvent.press(screen.getByTestId('voice-talk-back'));
        expect(useVoicePrefs.getState().talkBack).toBe(false);
        expect(calls.filter((c) => c.name === 'updateVoiceSettings')).toEqual([]);
        queryClient.clear();
    });

    it('a 403 on a setting is the PC-only notice', async () => {
        await mount('voice-settings', { updateVoiceSettings: () => Promise.reject(new GaiaApiError(403, 'Do this on the PC')) });
        await fireEvent.press(screen.getByTestId('voice-chime'));
        expect(await screen.findByTestId('voice-pc-only')).toBeTruthy();
        expect(screen.queryByTestId('voice-save-error')).toBeNull();
    });

    it("shows the phone's own languages and voices, never the PC's speech models", async () => {
        const { queryClient } = await mount('voice-settings');
        expect(await screen.findByText('English (United States)')).toBeTruthy();
        expect(screen.getByText('Arabic (Saudi Arabia)')).toBeTruthy();
        expect(screen.getByTestId('voice-language-option-en-US-note')).toHaveTextContent(t('mobileApp.voice.status.onPhone'));
        expect(screen.getByTestId('voice-language-option-ar-SA-note')).toHaveTextContent(t('mobileApp.voice.status.notSetUp'));
        expect(await screen.findByText('Ava')).toBeTruthy();
        expect(screen.getByText(t('mobileApp.voice.quality.premium'))).toBeTruthy();
        expect(screen.queryByText(t('voice.settings.models'))).toBeNull();
        expect(screen.queryByText('kokoro-v1')).toBeNull();
        expect(screen.queryByTestId('voice-asr')).toBeNull();
        queryClient.clear();
    });

    it('keeps a language that is not downloaded, on the phone, with the fix line', async () => {
        const { calls, queryClient } = await mount('voice-settings');
        await fireEvent.press(await screen.findByTestId('voice-language-option-ar-SA'));
        await waitFor(() => expect(useVoicePrefs.getState().language).toBe('ar-SA'));
        expect((await screen.findByTestId('voice-language-fix')).props.children).toBe(t('mobileApp.voice.missing.ios').replace(/ ›/g, '\u00A0›'));
        expect(await screen.findByText('Maged')).toBeTruthy();
        expect(calls.filter((c) => c.name === 'updateVoiceSettings')).toEqual([]);
        queryClient.clear();
    });

    it('Hear it plays the sample on the phone in that voice, and a second tap stops it', async () => {
        const speech = new FakeSpeech();
        speech.holdSpeech = true;
        const { calls, queryClient } = await mount('voice-settings', {}, speech);
        await fireEvent.press(await screen.findByTestId('voice-hear-fake.en-US.sam'));
        await waitFor(() => expect(speech.spoken).toEqual([expect.objectContaining({ text: t.bare('mobileApp.voice.sample'), voiceId: 'fake.en-US.sam', tag: 'en-US' })]));
        await waitFor(() => expect(screen.getByLabelText(`${t('readAloud.stop')}: Sam`)).toBeTruthy());
        await fireEvent.press(screen.getByTestId('voice-hear-fake.en-US.sam'));
        await waitFor(() => expect(speech.stopSpeakingCalls).toBe(1));
        expect(await screen.findByLabelText(`${t('mobileApp.voice.hearIt')}: Sam`)).toBeTruthy();
        await fireEvent.press(screen.getByTestId('voice-voices-option-fake.en-US.sam'));
        await waitFor(() => expect(useVoicePrefs.getState().voiceId).toBe('fake.en-US.sam'));
        expect(calls.filter((c) => c.name === 'speak' || c.name === 'updateSpeechSettings')).toEqual([]);
        queryClient.clear();
    });

    it('names Android voices "{language} voice {n}" by id, with the raw id only in the hint', async () => {
        const speech = new FakeSpeech();
        const id = (n: string) => `en-us-x-tp${n}-local`;
        speech.voiceList = [id('c'), id('a'), id('b')].map((v) => ({ id: v, name: v, language: 'en-US', quality: 'default' as const }));
        await mount('voice-settings', {}, speech, 'android');
        const english = 'English (United States)';
        const label = (n: number) => t.bare('mobileApp.voice.androidVoiceName', { language: english, n });
        const row = (v: string) => screen.getByTestId(`voice-voices-option-${v}`);
        // The number is tied to the word before it with a no-break space, so a narrow row never strands it.
        const tied = (n: number) => label(n).replace(/ (\d+)$/, '\u00A0$1');
        await waitFor(() => expect(row(id('a')).props.accessibilityLabel).toBe(tied(1)));
        expect(row(id('b')).props.accessibilityLabel).toBe(tied(2));
        expect(row(id('c')).props.accessibilityLabel).toBe(tied(3));
        expect(row(id('a')).props.accessibilityHint).toBe(id('a'));
        for (const v of ['a', 'b', 'c']) expect(screen.queryByText(id(v))).toBeNull();
        expect(screen.getByLabelText(`${t('mobileApp.voice.hearIt')}: ${label(1)}`)).toBeTruthy();
    });

    it('says so when the phone has no voice for the language', async () => {
        const speech = new FakeSpeech();
        speech.voiceList = [];
        const { queryClient } = await mount('voice-settings', {}, speech);
        expect((await screen.findByTestId('voice-no-voice')).props.children).toBe(t('mobileApp.voice.noVoice.ios', { language: keepTogether('English (United States)') }).replace(/ ›/g, '\u00A0›'));
        queryClient.clear();
    });

    it('the phone speech sections make no PC voice-settings or speech-model calls', async () => {
        const { calls, queryClient } = await mount('voice-settings');
        await fireEvent.press(await screen.findByTestId('voice-language-option-ar-SA'));
        await fireEvent.press(await screen.findByTestId('voice-hear-fake.ar-SA.maged'));
        await waitFor(() => expect(useVoicePrefs.getState().language).toBe('ar-SA'));
        expect(calls.filter((c) => (PC_SPEECH_CALLS as readonly string[]).includes(c.name))).toEqual([]);
        expect(calls.filter((c) => c.name === 'updateVoiceSettings' || c.name === 'updateSpeechSettings')).toEqual([]);
        for (const file of ['voice/SpeechRecognition.tsx', 'voice/PhoneVoices.tsx']) {
            const source = readFileSync(join(__dirname, file), 'utf8');
            expect(source).not.toMatch(/from '@\/(data|api)/);
        }
        queryClient.clear();
    });
});
