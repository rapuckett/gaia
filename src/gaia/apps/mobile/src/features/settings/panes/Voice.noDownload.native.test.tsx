// Copyright(C) 2026 Advanced Micro Devices, Inc. All rights reserved.
// SPDX-License-Identifier: MIT

import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { fireEvent, render, screen, within } from '@testing-library/react-native';
import type { ReactNode } from 'react';
import { Platform } from 'react-native';
import { SafeAreaProvider } from 'react-native-safe-area-context';

import { GaiaClientProvider } from '@/data';
import { FakeSpeech } from '@/features/voice/fakeSpeech';
import { SpeechOverride } from '@/features/voice/speech';
import { useVoicePrefs } from '@/features/voice/voicePrefs';
import { translator } from '@/i18n/useT';
import { ThemeProvider } from '@/ui';

import { SETTINGS_SCENES, settingsSceneClient } from '../devScenes';
import RunMode from './RunMode';
import Voice from './Voice';

jest.mock('expo-constants', () => ({ __esModule: true, default: { expoConfig: { version: 'test' } } }));
jest.mock('../openSettings', () => ({ openSettings: jest.fn() }));

const describeNative = Platform.OS === 'web' ? describe.skip : describe;
const t = translator('en');

const providers = (scene: string, speech: FakeSpeech | null, os: 'ios' | 'android') => {
    const client = settingsSceneClient(SETTINGS_SCENES[scene]!);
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
    return { wrapper, queryClient };
};

/** Every string a person reads or hears on the screen, minus the subtrees named by test id. */
type Node = NonNullable<typeof screen.root>;
function spoken(node: Node, skip: string[]): string[] {
    if (typeof node.props?.testID === 'string' && skip.includes(node.props.testID)) return [];
    const own = [node.props?.accessibilityLabel, node.props?.accessibilityHint].filter((s): s is string => typeof s === 'string');
    return [...own, ...node.children.flatMap((c) => (typeof c === 'string' ? [c] : spoken(c as unknown as Node, skip)))];
}

afterEach(() => {
    useVoicePrefs.setState({ language: null, voiceId: null });
});

describeNative('Settings > Voice never offers a GAIA download', () => {
    // The Android fix line sends people to their phone's own language settings, where its word "Download" is the OS's.
    const ALLOWED = ['voice-phone-own-speech', 'voice-language-fix'];
    const states: [string, boolean, 'ios' | 'android', boolean][] = [
        ['no module, iOS', false, 'ios', false],
        ['no module, Android', false, 'android', false],
        ['language set up, iOS', true, 'ios', false],
        ['language set up, Android', true, 'android', false],
        ['language not set up, iOS', true, 'ios', true],
        ['language not set up, Android', true, 'android', true],
    ];

    it.each(states)('%s', async (_name, withModule, os, notSetUp) => {
        const { wrapper, queryClient } = providers('voice-settings', withModule ? new FakeSpeech() : null, os);
        await render(<Voice />, { wrapper });
        await screen.findByTestId('voice-wake-word');
        if (withModule) await screen.findByTestId('voice-language-en-US-status');
        if (notSetUp) {
            await fireEvent.press(await screen.findByTestId('voice-language-option-ar-SA'));
            await screen.findByTestId('voice-language-fix');
            expect(screen.getByTestId('voice-language-ar-SA-status').props.children).toBe(t('mobileApp.voice.status.notSetUp'));
        }
        expect(screen.getByText(t('mobileApp.voice.phoneOwnSpeech'))).toBeTruthy();
        const read = spoken(screen.root!, ALLOWED);
        expect(read.filter((s) => /download/i.test(s))).toEqual([]);
        expect(screen.queryByRole('button', { name: /download/i })).toBeNull();
        if (notSetUp && os === 'ios') expect(spoken(screen.root!, ['voice-phone-own-speech']).filter((s) => /download/i.test(s))).toEqual([]);
        queryClient.clear();
    });
});

describeNative('The PC voice models sit under "Voice on your PC"', () => {
    it('in Run mode, by capability, apart from the other rows', async () => {
        const { wrapper, queryClient } = providers('mode-local', null, 'ios');
        await render(<RunMode />, { wrapper });
        const group = await screen.findByTestId('run-mode-pc-voice-local');
        expect(within(group).getByText(t('mobileApp.models.pcVoice.title'))).toBeTruthy();
        expect(within(group).getByText(t('mobileApp.models.pcVoice.lede'))).toBeTruthy();
        expect(within(group).getByTestId('run-mode-cap-local-speech_to_text')).toBeTruthy();
        expect(within(group).getByText(/Whisper Large v3 Turbo/)).toBeTruthy();
        expect(within(group).getByTestId('run-mode-cap-local-read_aloud')).toBeTruthy();
        expect(within(group).queryByTestId('run-mode-cap-local-vision')).toBeNull();
        expect(within(group).queryByTestId('run-mode-cap-local-images')).toBeNull();
        expect(screen.getByTestId('run-mode-cap-local-vision')).toBeTruthy();
        queryClient.clear();
    });
});
