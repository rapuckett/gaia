// Copyright(C) 2026 Advanced Micro Devices, Inc. All rights reserved.
// SPDX-License-Identifier: MIT

import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { act, cleanup, fireEvent, render, screen } from '@testing-library/react-native';
import { Platform } from 'react-native';

import type { RunModesView, VoiceSettings, VoiceStatus } from '@/api/client.types';
import { createFakeClient } from '@/api/fake';
import { GaiaClientProvider } from '@/data';
import { useConnectionStore } from '@/state/connection';
import { useVoiceStore, VOICE_START } from '@/state/voice';
import { SheetScope, ThemeProvider } from '@/ui';
import { sheetStore } from '@/ui/overlays/sheetStore';

import { FakeSpeech } from './fakeSpeech';
import { FakeVoiceNative, voiceRejection } from './fakeVoiceNative';
import { SpeechOverride } from './speech';
import type { MicAccess, MicOutcome } from './useMicAccess';
import { VoiceMode } from './VoiceMode';
import { VoiceScreen, type VoiceScreenActions } from './VoiceScreen';

jest.mock('react-native-safe-area-context', () => ({
    useSafeAreaInsets: () => ({ top: 0, bottom: 0, left: 0, right: 0 }),
    SafeAreaProvider: ({ children }: { children: React.ReactNode }) => children,
}));
jest.mock('expo-keep-awake', () => ({ activateKeepAwakeAsync: jest.fn(async () => undefined), deactivateKeepAwake: jest.fn(async () => undefined) }));

const describeNative = Platform.OS === 'web' ? describe.skip : describe;

const STATUS = {
    asr_model: 'Moonshine-Tiny-Streaming', captions: true, language: 'en', ready: true, silence_ms: 700, speaks: true, status_updates: true,
    tts_model: 'kokoro-v1', turn_taking: 'hands_free', volume: 80, chime: true, wake_word: false,
    models: [{ id: 'Moonshine-Tiny-Streaming', purpose: 'transcription', downloaded: true, size_gb: 0.15 }, { id: 'kokoro-v1', purpose: 'tts', downloaded: true, size_gb: 0.34 }],
} as VoiceStatus;
const SETTINGS = { language: null, asr_model: 'auto', turn_taking: 'hands_free', silence_ms: 700, status_updates: true, captions: true, wake_word: false, volume: 80, chime: true } as VoiceSettings;
const chat = (model: string, provider: 'local' | 'fireworks') => ({ model, display_name: model, provider, provider_name: null, default_model: model, default_display_name: model, customized: false });
const MODES: RunModesView = {
    active: 'cloud',
    modes: [
        { id: 'local', active: false, chat: chat('Gemma-4-E4B-it-GGUF', 'local'), capabilities: [] },
        { id: 'cloud', active: true, chat: chat('accounts/fireworks/models/kimi-k2', 'fireworks'), capabilities: [] },
    ],
} as RunModesView;

/** The mic gate as the test plays it: each ask() waits until the test answers it. */
function gate() {
    const asks: ((o: MicOutcome) => void)[] = [];
    const useMic = (): MicAccess => ({ ask: () => new Promise<MicOutcome>((resolve) => asks.push(resolve)), element: null, dismiss: () => undefined });
    return { asks, useMic };
}

const flush = async () => {
    for (let i = 0; i < 8; i++) await act(async () => new Promise((resolve) => setTimeout(resolve, 0)));
};

async function mount(status: Partial<VoiceStatus> = {}, speech: FakeSpeech | null = null) {
    const engine = new FakeVoiceNative();
    const data = { voiceStatus: { ...STATUS, ...status } as VoiceStatus, voiceSettings: SETTINGS, runModes: MODES };
    const client = createFakeClient(data);
    const queryClient = new QueryClient({ defaultOptions: { queries: { retry: false }, mutations: { retry: false } } });
    const mic = gate();
    const onClose = jest.fn();
    const view = await render(
        <QueryClientProvider client={queryClient}>
            <GaiaClientProvider client={client}>
                <ThemeProvider>
                    <SpeechOverride.Provider value={{ speech, os: 'ios' }}>
                        <VoiceMode chatId="c1" engine={engine} useMic={mic.useMic} onClose={onClose} onBackToChat={onClose} onPair={jest.fn()} />
                    </SpeechOverride.Provider>
                </ThemeProvider>
            </GaiaClientProvider>
        </QueryClientProvider>,
    );
    await flush();
    return { engine, data, client, mic, onClose, view };
}

afterEach(async () => {
    await cleanup();
});

describeNative('voice mode', () => {
    beforeEach(() => {
        useVoiceStore.setState({ ...VOICE_START });
        useConnectionStore.setState({ connection: { baseUrl: 'https://192.168.1.20:4443', pcId: 'pc-1', pinned: true } });
    });

    it('starts once the mic gate grants access, after a trip to Settings, and only once', async () => {
        const { engine, mic } = await mount();
        await flush();
        expect(engine.opened).toHaveLength(0);
        // The denied card is up; back from Settings with access on, the gate answers.
        await act(async () => mic.asks[0]?.('granted'));
        await flush();
        expect(engine.opened).toHaveLength(1);
        expect(engine.opened[0]?.url).toBe('wss://192.168.1.20:4443/api/voice/session');
        expect(mic.asks).toHaveLength(1);
    });

    it('Not now on the explainer closes voice mode', async () => {
        const { engine, mic, onClose } = await mount();
        await act(async () => mic.asks[0]?.('dismissed'));
        await flush();
        expect(onClose).toHaveBeenCalledTimes(1);
        expect(engine.opened).toHaveLength(0);
    });

    it('a mic refused by the phone goes back through the mic gate, then tries again', async () => {
        const { engine, mic } = await mount();
        engine.openError = voiceRejection('mic_denied');
        await act(async () => mic.asks[0]?.('granted'));
        await flush();
        expect(screen.getByTestId('voice-error-mic_denied')).toBeTruthy();
        await fireEvent.press(screen.getByTestId('voice-open-settings'));
        expect(mic.asks).toHaveLength(2);
        await act(async () => mic.asks[1]?.('granted'));
        await flush();
        expect(engine.opened).toHaveLength(2);
    });

    it('on a cloud model, Use Local switches chat to Local with no consent step and starts voice', async () => {
        const { engine, data, client, mic } = await mount({ ready: false, error_code: 'cloud_model' } as Partial<VoiceStatus>);
        await act(async () => mic.asks[0]?.('granted'));
        await flush();
        expect(useVoiceStore.getState().error).toMatchObject({ code: 'cloud_model' });
        expect(screen.getByTestId('voice-error-cloud_model')).toBeTruthy();
        expect(engine.opened).toHaveLength(0);
        data.voiceStatus = STATUS;
        await fireEvent.press(screen.getByTestId('voice-use-local'));
        await flush();
        expect(client.runModeCalls).toEqual([{ call: 'select', mode: 'local' }]);
        expect(engine.opened).toHaveLength(1);
        expect(useVoiceStore.getState().error).toBeNull();
    });
});

describeNative('the voice screen on Android back', () => {
    afterEach(() => act(() => sheetStore.reset()));

    it('closes an open sheet first, and only then lets voice mode close', async () => {
        const backStepRef: { current: (() => boolean) | null } = { current: null };
        const actions = new Proxy({}, { get: (_t, name) => (name === 'onLevels' ? () => () => undefined : () => undefined) }) as VoiceScreenActions;
        await render(
            <QueryClientProvider client={new QueryClient()}>
            <ThemeProvider>
                <SheetScope>
                    <VoiceScreen actions={actions} onBackToChat={jest.fn()} onClose={jest.fn()} initialSheet="work" backStepRef={backStepRef} />
                </SheetScope>
            </ThemeProvider>
            </QueryClientProvider>,
        );
        expect(backStepRef.current).toBeInstanceOf(Function);
        let closedSheet = false;
        await act(async () => {
            closedSheet = backStepRef.current?.() ?? false;
        });
        expect(closedSheet).toBe(true);
        expect(backStepRef.current?.()).toBe(false);
    });
});

describeNative('voice mode before the microphone', () => {
    beforeEach(() => {
        useVoiceStore.setState({ ...VOICE_START });
        useConnectionStore.setState({ connection: { baseUrl: 'https://192.168.1.20:4443', pcId: 'pc-1', pinned: true } });
    });

    it('unpaired, it shows the needs-your-PC card and never asks for the microphone', async () => {
        useConnectionStore.setState({ connection: null });
        const { mic, engine } = await mount();
        expect(await screen.findByTestId('voice-no-target')).toBeTruthy();
        expect(mic.asks).toHaveLength(0);
        expect(engine.opened).toHaveLength(0);
    });

    it("on a phone that can't recognize the language, it says why in place of the orb and never asks for the microphone", async () => {
        const speech = new FakeSpeech();
        speech.recognition['en-US'] = { ok: false, reason: 'language_not_on_device', language: 'en-US' };
        const { mic } = await mount({}, speech);
        expect(await screen.findByTestId('voice-unavailable')).toBeTruthy();
        expect(mic.asks).toHaveLength(0);
    });

    it('on a phone that can, it goes on to the microphone gate', async () => {
        const { mic } = await mount({}, new FakeSpeech());
        expect(mic.asks).toHaveLength(1);
        expect(screen.queryByTestId('voice-unavailable')).toBeNull();
    });
});
