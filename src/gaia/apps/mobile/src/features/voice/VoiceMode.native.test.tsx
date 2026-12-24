// Copyright(C) 2026 Advanced Micro Devices, Inc. All rights reserved.
// SPDX-License-Identifier: MIT

import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { act, cleanup, fireEvent, render, screen } from '@testing-library/react-native';
import { Platform } from 'react-native';

import type { StreamEvent, VoiceSettings } from '@/api/client.types';
import { createFakeClient } from '@/api/fake';
import { GaiaClientProvider } from '@/data';
import { setGalleryOfflineEngine, useOfflineStore } from '@/features/offline/offlineStore';
import { translator } from '@/i18n/useT';
import { useConnectionStore } from '@/state/connection';
import { useVoiceStore, VOICE_START } from '@/state/voice';
import { fakeOfflineEngine } from '@/test-support/fakeOfflineEngine';
import { SheetScope, ThemeProvider } from '@/ui';
import { sheetStore } from '@/ui/overlays/sheetStore';

import { FakeSpeech } from './fakeSpeech';
import { ANSWER_TAIL_MS } from './voiceLoop';
import { SpeechOverride } from './speech';
import type { MicAccess, MicOutcome } from './useMicAccess';
import { VoiceMode } from './VoiceMode';
import { VoiceScreen, type VoiceScreenActions } from './VoiceScreen';
import { STEP_TIMEOUT_MS } from './voiceSteps';

jest.mock('react-native-safe-area-context', () => ({
    useSafeAreaInsets: () => ({ top: 0, bottom: 0, left: 0, right: 0 }),
    SafeAreaProvider: ({ children }: { children: React.ReactNode }) => children,
}));
jest.mock('expo-keep-awake', () => ({ activateKeepAwakeAsync: jest.fn(async () => undefined), deactivateKeepAwake: jest.fn(async () => undefined) }));

const describeNative = Platform.OS === 'web' ? describe.skip : describe;

const SETTINGS = { language: null, asr_model: 'auto', turn_taking: 'hands_free', silence_ms: 700, status_updates: true, captions: true, wake_word: false, volume: 80, chime: true } as VoiceSettings;
const PAIRED = { baseUrl: 'https://192.168.1.20:4443', pcId: 'pc-1', pinned: true as const };
/** The PC's own voice routes: the phone must never call them now that voice runs on it. */
const PC_VOICE_CALLS = ['getVoiceStatus', 'downloadVoiceModel', 'speak', 'getSpeechModel'] as const;

/** The mic gate as the test plays it: each ask() waits until the test answers it. */
function gate() {
    const asks: ((o: MicOutcome) => void)[] = [];
    const useMic = (): MicAccess => ({ ask: () => new Promise<MicOutcome>((resolve) => asks.push(resolve)), element: null, dismiss: () => undefined });
    return { asks, useMic };
}

/** Set while a test runs on jest's fake timers, where a real zero-delay wait would never end. */
let fakeTimers = false;

const flush = async () => {
    for (let i = 0; i < 8; i++) await act(async () => (fakeTimers ? void jest.advanceTimersByTime(0) : new Promise((resolve) => setTimeout(resolve, 0))));
};

const event = (e: Record<string, unknown>) => e as unknown as StreamEvent;

/** A reply the test lets go of a step at a time: each `next()` releases the events queued for it. */
function scriptedReplies(...steps: StreamEvent[][]) {
    const gates: (() => void)[] = [];
    async function* replies(): AsyncIterable<StreamEvent> {
        for (const [i, step] of steps.entries()) {
            if (i > 0) await new Promise<void>((resolve) => gates.push(resolve));
            yield* step;
        }
    }
    return { replies, next: () => gates.shift()?.() };
}

async function mount(speech = new FakeSpeech(), replies?: (message: string) => AsyncIterable<StreamEvent>) {
    const client = createFakeClient({ voiceSettings: SETTINGS, ...(replies ? { replies } : {}) });
    const pcVoiceCalls: string[] = [];
    for (const name of PC_VOICE_CALLS) {
        (client as unknown as Record<string, unknown>)[name] = (...args: unknown[]) => {
            pcVoiceCalls.push(name);
            throw new Error(`voice mode called the PC's ${name}(${JSON.stringify(args).slice(0, 60)})`);
        };
    }
    const queryClient = new QueryClient({ defaultOptions: { queries: { retry: false }, mutations: { retry: false } } });
    const mic = gate();
    const onClose = jest.fn();
    const view = await render(
        <QueryClientProvider client={queryClient}>
            <GaiaClientProvider client={client}>
                <ThemeProvider>
                    <SpeechOverride.Provider value={{ speech, os: 'ios' }}>
                        <SheetScope>
                            <VoiceMode chatId="c1" useMic={mic.useMic} onClose={onClose} onBackToChat={onClose} onPair={jest.fn()} />
                        </SheetScope>
                    </SpeechOverride.Provider>
                </ThemeProvider>
            </GaiaClientProvider>
        </QueryClientProvider>,
    );
    await flush();
    return { speech, client, mic, onClose, view, pcVoiceCalls };
}

async function granted(m: Awaited<ReturnType<typeof mount>>) {
    await act(async () => m.mic.asks[0]?.('granted'));
    await flush();
}

const say = async (speech: FakeSpeech, text: string) => {
    await act(async () => speech.emitPartial(text));
    await act(async () => speech.emitFinal(text));
    await flush();
};

afterEach(async () => {
    await cleanup();
});

describeNative('voice mode on the phone', () => {
    beforeEach(() => {
        useVoiceStore.setState({ ...VOICE_START });
        useConnectionStore.setState({ connection: PAIRED });
    });

    it("listens on the phone's own recognizer once the mic gate grants, and never opens the PC's voice session", async () => {
        const m = await mount();
        expect(m.speech.listens).toHaveLength(0);
        await granted(m);
        expect(m.speech.listens).toEqual([{ tag: 'en-US', partials: true }]);
        expect(useVoiceStore.getState().phase).toBe('listening');
        expect(m.pcVoiceCalls).toEqual([]);
    });

    it('Not now on the explainer closes voice mode without listening', async () => {
        const m = await mount();
        await act(async () => m.mic.asks[0]?.('dismissed'));
        await flush();
        expect(m.onClose).toHaveBeenCalledTimes(1);
        expect(m.speech.listens).toHaveLength(0);
    });

    it('goes listen → send → speak sentence by sentence → listen, and talking over GAIA stops the voice', async () => {
        const reply = scriptedReplies(
            [event({ type: 'chunk', content: '<spoken>You have two meetings. The first' })],
            [event({ type: 'chunk', content: ' is at nine.</spoken>\n\n| Time | Meeting |' }), event({ type: 'done' })],
        );
        const speech = new FakeSpeech();
        speech.holdSpeech = true;
        const m = await mount(speech, reply.replies);
        await granted(m);

        await say(speech, "What's on my calendar?");
        expect(m.client.sent).toEqual([{ sessionId: 'c1', message: "What's on my calendar?", replyStyle: 'voice' }]);
        // Spoken as each sentence completes, before the reply is done.
        expect(speech.spoken.map((s) => s.text)).toEqual(['You have two meetings.']);
        expect(speech.spoken[0]).toMatchObject({ tag: 'en-US' });
        expect(useVoiceStore.getState().phase).toBe('speaking');

        await act(async () => reply.next());
        await flush();
        expect(speech.spoken.map((s) => s.text)).toEqual(['You have two meetings.', 'The first is at nine.']);
        // It listens again while it speaks, so it can be interrupted.
        expect(speech.listens).toHaveLength(2);

        await act(async () => speech.emitPartial('wait, stop'));
        expect(speech.stopSpeakingCalls).toBeGreaterThan(0);
        expect(speech.isSpeaking).toBe(false);
        expect(m.pcVoiceCalls).toEqual([]);
    });

    it('when GAIA finishes speaking it is listening again', async () => {
        const reply = scriptedReplies([event({ type: 'chunk', content: '<spoken>Done.</spoken>' }), event({ type: 'done' })]);
        const speech = new FakeSpeech();
        speech.holdSpeech = true;
        const m = await mount(speech, reply.replies);
        await granted(m);
        await say(speech, 'Turn on the lights');
        expect(useVoiceStore.getState().phase).toBe('speaking');
        await act(async () => speech.finishSpeaking(true));
        await flush();
        expect(useVoiceStore.getState().phase).toBe('listening');
        expect(speech.listening).not.toBeNull();
    });

    it('a spoken yes answers the approval through the chat route, as a tap would (VOX-13)', async () => {
        const reply = scriptedReplies(
            [event({ type: 'permission_request', tool: 'run_shell_command', tool_args: { command: 'rm -rf ./build/logs' }, confirm_id: 'c-77', timeout_seconds: 600 })],
            [event({ type: 'chunk', content: '<spoken>Deleted.</spoken>' }), event({ type: 'done' })],
        );
        const speech = new FakeSpeech();
        const m = await mount(speech, reply.replies);
        await granted(m);
        await say(speech, 'Delete the old build logs');
        expect(speech.spoken.map((s) => s.text)).toContain(translator('en').bare('voice.askYesNo'));

        // Said once her question has been over for a moment.
        const later = Date.now() + ANSWER_TAIL_MS;
        const clock = jest.spyOn(Date, 'now').mockReturnValue(later);
        await say(speech, 'yes, go ahead');
        clock.mockRestore();
        expect(m.client.confirmations).toEqual([expect.objectContaining({ session_id: 'c1', approved: true, always: false, confirm_id: 'c-77' })]);
        expect(m.pcVoiceCalls).toEqual([]);
        await act(async () => reply.next());
        await flush();
    });

    it("a speech permission refused at the recognizer says why in place of the orb, never the PC's voice", async () => {
        const speech = new FakeSpeech();
        speech.listenRefusal = { reason: 'no_permission', which: 'speech' };
        const m = await mount(speech);
        await granted(m);
        expect(await screen.findByTestId('voice-unavailable')).toBeTruthy();
        expect(screen.getByTestId('voice-unavailable-open-settings')).toBeTruthy();
        expect(m.pcVoiceCalls).toEqual([]);
    });
});

describeNative('voice mode before the microphone', () => {
    beforeEach(() => {
        useVoiceStore.setState({ ...VOICE_START });
        useConnectionStore.setState({ connection: PAIRED });
    });

    it('unpaired with offline chat off, it shows the needs-your-PC card and never asks for the microphone', async () => {
        useConnectionStore.setState({ connection: null });
        const m = await mount();
        expect(await screen.findByTestId('voice-no-target')).toBeTruthy();
        expect(screen.queryByTestId('voice-no-target-offline')).toBeNull();
        expect(m.mic.asks).toHaveLength(0);
        expect(m.speech.listens).toHaveLength(0);
    });

    it("on a phone that can't recognize the language, it says why in place of the orb and never asks for the microphone", async () => {
        const speech = new FakeSpeech();
        speech.recognition['en-US'] = { ok: false, reason: 'language_not_on_device', language: 'en-US' };
        const m = await mount(speech);
        expect(await screen.findByTestId('voice-unavailable')).toBeTruthy();
        expect(m.mic.asks).toHaveLength(0);
    });

    it('on a phone that can, it goes on to the microphone gate', async () => {
        const m = await mount();
        expect(m.mic.asks).toHaveLength(1);
        expect(screen.queryByTestId('voice-unavailable')).toBeNull();
    });

    it('shows that it is getting the microphone ready, and names the check that hung instead of closing', async () => {
        jest.useFakeTimers();
        fakeTimers = true;
        try {
            const speech = new FakeSpeech();
            speech.hang.add('recognitionAvailability');
            const m = await mount(speech);
            expect(screen.getByText('Getting the microphone ready…')).toBeTruthy();
            await act(async () => jest.advanceTimersByTime(STEP_TIMEOUT_MS.recognitionAvailability));
            expect(screen.getByText("The phone didn't answer in time")).toBeTruthy();
            expect(screen.getByText(/recognitionAvailability didn't answer/)).toBeTruthy();
            expect(m.onClose).not.toHaveBeenCalled();
            expect(m.mic.asks).toHaveLength(0);
            speech.hang.clear();
            await act(async () => fireEvent.press(screen.getByText('Try again')));
            await flush();
            expect(m.mic.asks).toHaveLength(1);
        } finally {
            fakeTimers = false;
            jest.useRealTimers();
        }
    });

    it('a check that fails shows why, with Close, instead of closing on its own', async () => {
        const speech = new FakeSpeech();
        speech.recognitionAvailability = async () => {
            throw new Error('gaia-speech sent an availability this version of the app can\'t read');
        };
        const m = await mount(speech);
        expect(await screen.findByText("Voice mode couldn't start")).toBeTruthy();
        expect(m.onClose).not.toHaveBeenCalled();
        await act(async () => fireEvent.press(screen.getByText('Close')));
        expect(m.onClose).toHaveBeenCalledTimes(1);
    });

    it('a refused microphone says why with the way to Settings, instead of closing', async () => {
        const m = await mount();
        await act(async () => m.mic.asks[0]?.('denied'));
        await flush();
        expect(await screen.findByTestId('voice-unavailable')).toBeTruthy();
        expect(screen.getByTestId('voice-unavailable-open-settings')).toBeTruthy();
        expect(m.onClose).not.toHaveBeenCalled();
        expect(m.speech.listens).toHaveLength(0);
    });

    it('asks for speech recognition before the first listen', async () => {
        const m = await mount();
        await granted(m);
        expect(m.speech.calls.filter((c) => c === 'requestPermissions' || c === 'listen').slice(0, 2)).toEqual(['requestPermissions', 'listen']);
    });

    it("in a build without the speech module, it says voice isn't in this build", async () => {
        const onClose = jest.fn();
        await render(
            <ThemeProvider>
                <SpeechOverride.Provider value={{ speech: null, os: 'ios' }}>
                    <VoiceMode chatId="c1" onClose={onClose} onBackToChat={onClose} onPair={jest.fn()} />
                </SpeechOverride.Provider>
            </ThemeProvider>,
        );
        expect(screen.getByText("Voice isn't available in this build")).toBeTruthy();
        expect(screen.queryByText('Try again')).toBeNull();
    });
});

describeNative('voice mode on offline chat', () => {
    const INITIAL = useOfflineStore.getState();
    let engine: ReturnType<typeof fakeOfflineEngine>;

    beforeEach(() => {
        useVoiceStore.setState({ ...VOICE_START });
        useConnectionStore.setState({ connection: null });
        engine = fakeOfflineEngine();
        setGalleryOfflineEngine(engine.native);
        useOfflineStore.setState({ ...INITIAL, hydrated: true }, true);
    });
    afterEach(() => {
        setGalleryOfflineEngine(null);
        useOfflineStore.setState(INITIAL, true);
    });

    it('with the developer switch on and the model ready, Use offline chat talks to the engine on this phone and reads its reply', async () => {
        const speech = new FakeSpeech();
        const m = await mount(speech);
        await fireEvent.press(await screen.findByTestId('voice-no-target-offline'));
        await flush();
        await act(async () => m.mic.asks[0]?.('granted'));
        await flush();
        expect(engine.native.load).toHaveBeenCalledTimes(1);
        expect(useVoiceStore.getState().offline).toBe(true);
        expect(screen.getByText('On this phone')).toBeTruthy();

        await say(speech, 'Tell me a joke');
        expect(engine.native.chat).toHaveBeenCalledTimes(1);
        await act(async () => engine.emit('Why did the phone nap? It was low on battery. '));
        expect(speech.spoken.map((s) => s.text)).toEqual(['Why did the phone nap?', 'It was low on battery.']);
        await act(async () => engine.finish());
        await flush();
        expect(useVoiceStore.getState().turnRunning).toBe(false);
        expect(m.client.sent).toEqual([]);
        expect(m.pcVoiceCalls).toEqual([]);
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

describeNative('a tool call waiting for your OK', () => {
    it('says so in the state word and the work sheet, with no running words', async () => {
        useVoiceStore.setState({
            ...VOICE_START,
            phase: 'thinking',
            waiting: true,
            log: [{ id: 1, kind: 'tool', text: '', tool: 'run_shell_command', label: 'Running command', done: false }],
        });
        const actions = new Proxy({}, { get: (_t, name) => (name === 'onLevels' ? () => () => undefined : () => undefined) }) as VoiceScreenActions;
        await render(
            <QueryClientProvider client={new QueryClient()}>
                <ThemeProvider>
                    <SheetScope>
                        <VoiceScreen actions={actions} onBackToChat={jest.fn()} onClose={jest.fn()} initialSheet="work" />
                    </SheetScope>
                </ThemeProvider>
            </QueryClientProvider>,
        );
        expect(screen.getByTestId('voice-state', { includeHiddenElements: true }).props.children).toBe('Waiting for you');
        expect(screen.getAllByText('Waiting for you', { includeHiddenElements: true })).toHaveLength(2);
        expect(screen.queryByText('Running command', { includeHiddenElements: true })).toBeNull();
        await act(() => sheetStore.reset());
    });
});

describeNative('the push-to-talk button', () => {
    const mount = async () => {
        useVoiceStore.setState({ pushToTalk: true, phase: 'ptt_idle' });
        const calls = { holdStart: jest.fn(), holdEnd: jest.fn(), holdCancel: jest.fn() };
        const actions = new Proxy(calls, { get: (target, name) => (name === 'onLevels' ? () => () => undefined : ((target as Record<string, unknown>)[name as string] ?? (() => undefined))) }) as unknown as VoiceScreenActions;
        await render(
            <QueryClientProvider client={new QueryClient()}>
                <ThemeProvider>
                    <SheetScope>
                        <VoiceScreen actions={actions} onBackToChat={jest.fn()} onClose={jest.fn()} />
                    </SheetScope>
                </ThemeProvider>
            </QueryClientProvider>,
        );
        return calls;
    };
    afterEach(() => {
        jest.restoreAllMocks();
        useVoiceStore.setState({ pushToTalk: false });
    });

    it('a quick tap sends no turn and shows the hold hint on screen', async () => {
        const calls = await mount();
        expect(screen.queryByTestId('voice-hold-hint')).toBeNull();
        const big = screen.getByTestId('voice-big');
        await fireEvent(big, 'pressIn');
        await fireEvent(big, 'pressOut');
        expect(calls.holdStart).toHaveBeenCalledTimes(1);
        expect(calls.holdCancel).toHaveBeenCalledTimes(1);
        expect(calls.holdEnd).not.toHaveBeenCalled();
        expect(await screen.findByTestId('voice-hold-hint')).toBeTruthy();
    });

    it('a long press still ends the hold and sends it, with no hint', async () => {
        const calls = await mount();
        const now = jest.spyOn(Date, 'now');
        now.mockReturnValue(1_000);
        const big = screen.getByTestId('voice-big');
        await fireEvent(big, 'pressIn');
        now.mockReturnValue(2_500);
        await fireEvent(big, 'pressOut');
        expect(calls.holdEnd).toHaveBeenCalledTimes(1);
        expect(calls.holdCancel).not.toHaveBeenCalled();
        expect(screen.queryByTestId('voice-hold-hint')).toBeNull();
    });
});
