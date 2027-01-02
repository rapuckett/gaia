// Copyright(C) 2026 Advanced Micro Devices, Inc. All rights reserved.
// SPDX-License-Identifier: MIT

import AsyncStorage from '@react-native-async-storage/async-storage';
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { act, cleanup, fireEvent, render, renderHook, screen, waitFor } from '@testing-library/react-native';
import { AccessibilityInfo, AppState, type AppStateStatus, Platform, Text } from 'react-native';

import { APPROVAL_ARM_MS } from '@webui/utils/permissionPrompts.core';

import type { ActiveModel, GaiaClient, Session, StreamEvent, VoiceSettings } from '@/api/client.types';
import { GaiaApiError, GaiaNetworkError } from '@/api/errors';
import { createFakeClient } from '@/api/fake';
import { createHttpClient } from '@/api/http';
import { dropAllTurns, GaiaClientProvider } from '@/data';
import { answerQuestion } from '@/data/mutations';
import { soundSince } from '@/features/audio/appSound';
import { useReadAloudStore } from '@/features/audio/readAloudStore';
import { useTalkBack } from '@/features/audio/talkBack';
import { setGalleryOfflineEngine, useOfflineStore } from '@/features/offline/offlineStore';
import { withCloudConsent } from '@/features/cloud-consent';
import { useComposerQueueStore } from '@/features/composer/composerQueue';
import { keepUnsent } from '@/features/composer/keepUnsent';
import { useDropPcDataOnChange } from '@/features/pairing/pairedPcs';
import { translator } from '@/i18n/useT';
import { IDLE_TURN, readTurn, useChatStreamStore, writeTurn } from '@/state/chatStreams';
import { resetCloudConsentForTest } from '@/state/cloudConsent';
import { answerConsent, useCloudConsentPrompt } from '@/state/cloudConsentPrompt';
import { useConnectionStore } from '@/state/connection';
import { useUndecidedStore } from '@/state/undecidedSends';
import { readUnsent } from '@/state/unsentMessages';
import { useVoiceStore, VOICE_START } from '@/state/voice';
import { createRecordingFetch, streamResponse } from '@/test-support/fakeFetch';
import { fakeOfflineEngine } from '@/test-support/fakeOfflineEngine';
import { sheetsLeave } from '@/test-support/sheetFade';
import { ARRIVED_MARGIN_MS } from '@/ui/overlays/SheetHost';
import { motion } from '@/ui/tokens/generated';
import { SheetScope, ThemeProvider } from '@/ui';
import { sheetStore } from '@/ui/overlays/sheetStore';

import { FakeSpeech } from './fakeSpeech';
import { SpeechOverride } from './speech';
import type { MicAccess, MicOutcome } from './useMicAccess';
import { ANSWER_TAIL_MS } from './voiceLoop';
import { VoiceMode } from './VoiceMode';
import { VoiceScreen, type VoiceScreenActions } from './VoiceScreen';
import { STEP_TIMEOUT_MS } from './voiceSteps';

jest.mock('react-native-safe-area-context', () => ({
    useSafeAreaInsets: () => ({ top: 0, bottom: 0, left: 0, right: 0 }),
    useSafeAreaFrame: () => ({ x: 0, y: 0, width: 390, height: 844 }),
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

const flush = async () => {
    for (let i = 0; i < 8; i++) await act(async () => { jest.advanceTimersByTime(0); });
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

async function mount(speech = new FakeSpeech(), replies?: (message: string) => AsyncIterable<StreamEvent>, guard: (client: GaiaClient) => GaiaClient = (c) => c) {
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
            <GaiaClientProvider client={guard(client)}>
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

/** Long enough for the card's wait, and for GAIA's voice to have left the room. */
const still = async () => {
    // First the sheet's fade ends and it arrives, then the wait runs.
    await act(async () => { jest.advanceTimersByTime(motion.duration.Fast + ARRIVED_MARGIN_MS); });
    await act(async () => { jest.advanceTimersByTime(Math.max(APPROVAL_ARM_MS, ANSWER_TAIL_MS) + 50); });
};

const say = async (speech: FakeSpeech, text: string) => {
    await act(async () => speech.emitPartial(text));
    await act(async () => speech.emitFinal(text));
    await flush();
};

beforeEach(() => jest.useFakeTimers());
afterEach(async () => {
    await cleanup();
    jest.useRealTimers();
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

    it('stops a reply being read and talk-back when it opens', async () => {
        const speech = new FakeSpeech();
        speech.holdSpeech = true;
        const voice = { language: 'en-US', voiceId: null, appLocale: 'en', rate: 1 };
        await act(async () => useReadAloudStore.getState().read(speech, 'c1:7', 'Yes.', voice));
        useTalkBack.setState({ readingId: 'c1:7' });
        expect(soundSince(Infinity)).toBe(true);
        const m = await mount(speech);
        await granted(m);
        expect(useReadAloudStore.getState().messageId).toBeNull();
        expect(useTalkBack.getState().readingId).toBeNull();
        expect(soundSince(Infinity)).toBe(false);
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

        await still();
        await say(speech, 'yes, go ahead');
        expect(m.client.confirmations).toEqual([expect.objectContaining({ session_id: 'c1', approved: true, always: false, confirm_id: 'c-77' })]);
        expect(m.pcVoiceCalls).toEqual([]);
        await act(async () => reply.next());
        await flush();
    });

    const request = (id: string, command: string, more: object = {}) =>
        event({ type: 'permission_request', tool: 'run_shell_command', args: { command }, confirm_id: id, timeout_seconds: 600, ...more });

    it('a second approval gets a card of its own, whose wait starts over', async () => {
        const reply = scriptedReplies([request('c-1', 'ls')], [request('c-2', 'ls -la')], [event({ type: 'done' })]);
        const speech = new FakeSpeech();
        const m = await mount(speech, reply.replies);
        await granted(m);
        await say(speech, 'List the files');
        await still();
        await act(async () => reply.next());
        await flush();
        expect(screen.getByText('ls -la')).toBeTruthy();
        await fireEvent.press(screen.getByTestId('perm-allow'));
        expect(m.client.confirmations).toEqual([]);
        await still();
        await fireEvent.press(screen.getByTestId('perm-allow'));
        await flush();
        expect(m.client.confirmations).toEqual([expect.objectContaining({ approved: true, confirm_id: 'c-2' })]);
        await act(async () => reply.next());
        await flush();
    });

    describe('a stop word over a turn typed in the chat', () => {
        const typed = { ...IDLE_TURN, status: 'streaming' as const };
        const stoppedNotes = () => useVoiceStore.getState().log.filter((row) => row.kind === 'note' && row.text === translator('en')('voice.stopped'));
        afterEach(() => writeTurn('c1', null));

        it.each([
            ['says so once it has stopped', 'stopped' as const, 1],
            ['says nothing when it ended on its own after all', undefined, 0],
        ])('%s', async (_, stopState, notes) => {
            writeTurn('c1', typed);
            const speech = new FakeSpeech();
            const m = await mount(speech);
            await granted(m);
            await say(speech, 'stop');
            await act(async () => writeTurn('c1', { ...IDLE_TURN, stopState }));
            await flush();
            expect(stoppedNotes()).toHaveLength(notes);
        });

        it('counts when that turn began as the spoken one was put away', async () => {
            const sent: string[] = [];
            const speech = new FakeSpeech();
            const m = await mount(speech, async function* (message) {
                sent.push(message);
                yield event({ type: 'chunk', content: '<spoken>Done.</spoken>' });
                yield event({ type: 'done' });
            });
            await granted(m);
            let began = false;
            const unwatch = useChatStreamStore.subscribe((now, before) => {
                if (began || (before.turns.c1?.status ?? 'idle') === 'idle' || (now.turns.c1?.status ?? 'idle') !== 'idle') return;
                began = true;
                writeTurn('c1', typed);
            });
            await say(speech, 'List the files');
            await still();
            unwatch();
            expect(began).toBe(true);
            await say(speech, 'stop');
            await act(async () => writeTurn('c1', { ...IDLE_TURN, stopState: 'stopped' }));
            await flush();
            expect(sent).toEqual(['List the files']);
            expect(stoppedNotes()).toHaveLength(1);
        });
    });

    describe("GAIA's questions", () => {
        const t = translator('en');
        const QUESTION = { type: 'needs_input', request_id: 'q-1', question: 'Which folder?', allow_free_text: true, options: [{ value: 'dl', label: 'Downloads', description: '' }, { value: 'docs', label: 'Documents', description: '' }] };
        const asked = async (question: object) => {
            const reply = scriptedReplies([event({ ...QUESTION, ...question })], [event({ type: 'chunk', content: '<spoken>Tidied.</spoken>' }), event({ type: 'done' })]);
            const speech = new FakeSpeech();
            const m = await mount(speech, reply.replies);
            await granted(m);
            await say(speech, 'Tidy a folder');
            return { ...m, reply };
        };
        const finish = async (reply: { next(): void }) => {
            await act(async () => reply.next());
            await flush();
        };
        afterEach(async () => {
            await act(async () => dropAllTurns());
        });
        const gone = () => waitFor(() => expect(screen.queryByTestId('question-to-chat')).toBeNull());

        it('a tapped choice answers it on the voice screen, and the card leaves', async () => {
            const m = await asked({});
            expect(m.speech.spoken.map((s) => s.text)).toEqual([t.bare('voice.needsYou')]);
            expect(screen.getByText(t('mobileApp.voice.typeInChatOrPick'))).toBeTruthy();
            expect(screen.queryByText(t('question.typeHint'))).toBeNull();
            await fireEvent.press(screen.getByText('Downloads'));
            await flush();
            expect(m.client.answers).toEqual([{ session_id: 'c1', request_id: 'q-1', value: 'dl', display: 'Downloads' }]);
            await gone();
            expect(screen.queryByText('Downloads')).toBeNull();
            expect(m.onClose).not.toHaveBeenCalled();
            await finish(m.reply);
            expect(m.speech.spoken.at(-1)?.text).toBe('Tidied.');
        });

        it('choices alone offer no way to type', async () => {
            const m = await asked({ allow_free_text: false });
            expect(screen.getByText('Downloads')).toBeTruthy();
            expect(screen.queryByTestId('question-to-chat')).toBeNull();
            await finish(m.reply);
        });

        it('a sensitive one shows no card here', async () => {
            const m = await asked({ sensitive: true });
            expect(readTurn('c1').pendingQuestion).toMatchObject({ request_id: 'q-1' });
            expect(screen.queryByText('Which folder?')).toBeNull();
            expect(screen.queryByTestId('question-to-chat')).toBeNull();
            await finish(m.reply);
        });

        it('one that takes typed text goes to the chat, where it still waits and the turn goes on', async () => {
            const m = await asked({ options: [] });
            expect(m.speech.spoken.map((s) => s.text)).toEqual([t.bare('voice.needsYou')]);
            expect(screen.getByText(t('mobileApp.voice.typeInChat'))).toBeTruthy();
            await fireEvent.press(screen.getByTestId('question-to-chat'));
            expect(m.onClose).toHaveBeenCalledTimes(1);
            await act(async () => m.view.unmount());
            await flush();
            expect(readTurn('c1').status).not.toBe('idle');
            expect(readTurn('c1').pendingQuestion).toMatchObject({ request_id: 'q-1' });
            await act(async () => void (await answerQuestion(m.client, { session_id: 'c1', request_id: 'q-1', value: 'Taxes' })));
            expect(readTurn('c1').pendingQuestion).toBeNull();
            await finish(m.reply);
            expect(m.client.cancelled).toEqual([]);
            expect(readTurn('c1').status).toBe('idle');
        });

        const word = () => screen.getByTestId('voice-state');
        /** Listening again after a mute, with the question still open. */
        const unmuted = async () => {
            expect(word()).toHaveTextContent(t.bare('activity.waiting'));
            await fireEvent.press(screen.getByTestId('voice-mute'));
            await fireEvent.press(screen.getByTestId('voice-mute'));
            await flush();
            expect(useVoiceStore.getState().phase).toBe('listening');
        };

        it.each([
            ['with choices and typing', {}],
            ['with choices', { allow_free_text: false }],
            ['typed', { options: [] }],
        ])('the state says GAIA waits while one is open, also after a mute, and says it listens once answered (%s)', async (_name, question) => {
            const m = await asked(question);
            await unmuted();
            expect(word()).toHaveTextContent(t.bare('activity.waiting'));
            expect(m.speech.listening).not.toBeNull();
            expect(screen.getByTestId('voice-big')).toBeEnabled();
            await act(async () => void (await answerQuestion(m.client, { session_id: 'c1', request_id: 'q-1', value: 'dl' })));
            await flush();
            expect(word()).toHaveTextContent(t.bare('voice.state.listening'));
            await finish(m.reply);
        });

        it('after a mute, the state says it listens as soon as the question expires', async () => {
            const m = await asked({ request_id: 'q-expires', timeout_seconds: 5 });
            await unmuted();
            expect(word()).toHaveTextContent(t.bare('activity.waiting'));
            await act(async () => { jest.advanceTimersByTime(6000); });
            expect(screen.getByText(t('question.expired'))).toBeTruthy();
            expect(readTurn('c1').pendingQuestion).not.toBeNull();
            expect(word()).toHaveTextContent(t.bare('voice.state.listening'));
            await finish(m.reply);
        });

        it('a permission request right after an answer has the place to itself, and its wait is the usual one', async () => {
            const reply = scriptedReplies([event(QUESTION)], [request('c-after', 'ls')], [event({ type: 'done' })]);
            const speech = new FakeSpeech();
            const m = await mount(speech, reply.replies);
            await granted(m);
            await say(speech, 'Tidy a folder');
            let leaving: ReturnType<typeof screen.getByText> | null = screen.getByText('Downloads');
            while (leaving && !leaving.props.exiting) leaving = leaving.parent;
            // A fade and nothing else: the library keeps the leaving view out of the layout.
            expect(Object.keys((leaving?.props.exiting as (v: object) => { animations: object })({}).animations)).toEqual(['opacity']);
            await act(async () => void (await answerQuestion(m.client, { session_id: 'c1', request_id: 'q-1', value: 'dl' })));
            await act(async () => reply.next());
            await flush();
            expect(screen.queryByText('Downloads')).toBeNull();
            expect(screen.getByTestId('perm-card')).toBeTruthy();
            await fireEvent.press(screen.getByTestId('perm-allow'));
            expect(m.client.confirmations).toEqual([]);
            await still();
            await fireEvent.press(screen.getByTestId('perm-allow'));
            await flush();
            expect(m.client.confirmations).toEqual([expect.objectContaining({ approved: true, confirm_id: 'c-after' })]);
            await act(async () => reply.next());
            await flush();
        });
    });

    it('still waits for a second approval when the PC then says the first is over', async () => {
        const over = (id: string) => event({ type: 'permission_resolved', confirm_id: id, approved: false });
        const reply = scriptedReplies([request('w-1', 'ls')], [request('w-2', 'ls -la'), over('w-1')], [over('w-2')], [event({ type: 'done' })]);
        const speech = new FakeSpeech();
        const m = await mount(speech, reply.replies);
        await granted(m);
        await say(speech, 'List the files');
        await act(async () => reply.next());
        await flush();
        expect(screen.getByText('ls -la')).toBeTruthy();
        expect(useVoiceStore.getState().waiting).toBe(true);
        await act(async () => reply.next());
        await flush();
        expect(screen.queryByText('ls -la')).toBeNull();
        expect(useVoiceStore.getState().waiting).toBe(false);
        await act(async () => reply.next());
        await flush();
    });

    it.each([
        ['once', 'yes', 'voice.allowed' as const, null, 'mobileApp.error.httpNoDetail' as const, 'Not this one.'],
        ['deny', 'no', 'voice.denied' as const, null, 'mobileApp.error.httpNoDetail' as const, 'Not this one.'],
        ['too long', 'yes', 'voice.allowed' as const, { code: 'request_cut_short', message: 'Not this one.' }, 'mobileApp.voice.tooLong' as const, translator('en')('prompt.cutShort')],
    ])('a spoken answer the PC refuses is said to have failed, not confirmed, and can be given again: %s', async (name, word, confirmed, body, line, shown) => {
        // Answered requests are remembered by id, across tests too.
        const id = `c-9 ${name}`;
        const reply = scriptedReplies([request(id, 'ls')], [event({ type: 'done' })]);
        const speech = new FakeSpeech();
        const m = await mount(speech, reply.replies);
        const confirmTool = m.client.confirmTool;
        m.client.confirmTool = async () => {
            throw new GaiaApiError(409, 'Not this one.', undefined, undefined, body);
        };
        await granted(m);
        await say(speech, 'List the files');
        await still();
        await say(speech, word);
        const notes = () => useVoiceStore.getState().log.filter((row) => row.kind === 'note').map((row) => row.text);
        await waitFor(() => expect(speech.spoken.map((s) => s.text)).toContain(translator('en').bare(line)));
        await flush();
        expect(notes()).not.toContain(translator('en')(confirmed));
        expect(screen.getByText(shown)).toBeTruthy();
        m.client.confirmTool = confirmTool;
        await still();
        await say(speech, 'no');
        expect(m.client.confirmations).toEqual([expect.objectContaining({ approved: false, confirm_id: id })]);
        expect(notes()).toContain(translator('en')('voice.denied'));
        await act(async () => reply.next());
        await flush();
    });

    it.each([
        ['cut', { text: 'print(1)', hidden_lines: 9 }, 'mobileApp.voice.tooLong' as const],
        ['unreadable', { unreadable: 'missing' }, 'prompt.scriptCantRead' as const],
        ['not certain', { unreadable: 'unreadable', unsure: true }, 'prompt.scriptUnsure' as const],
        ['in doubt over a variable', { unreadable: 'unreadable', unsure: true, unsure_reason: 'file', unsure_variable: 'LD_PRELOAD' }, 'prompt.scriptUnsure' as const],
        ['marked deny only', { text: 'print(1)', hidden_lines: 0, deny_only: true }, 'prompt.scriptDenyOnly' as const],
    ])('a yes to a script the PC could not send whole says why it counts for nothing: %s', async (name, script, line) => {
        const id = `c-script ${name}`;
        const reply = scriptedReplies([event({ type: 'permission_request', tool: 'execute_python_file', args: { file_path: '/Users/Shared/a.py', _script: script }, confirm_id: id, timeout_seconds: 600 })], [event({ type: 'done' })]);
        const speech = new FakeSpeech();
        const m = await mount(speech, reply.replies);
        await granted(m);
        await say(speech, 'Run it');
        await still();
        await say(speech, 'yes');
        await waitFor(() => expect(speech.spoken.map((s) => s.text)).toContain(translator('en').bare(line)));
        expect(m.client.confirmations).toEqual([]);
        await say(speech, 'no');
        await flush();
        expect(m.client.confirmations).toEqual([expect.objectContaining({ approved: false, confirm_id: id })]);
        await act(async () => reply.next());
        await flush();
    });

    it('a yes whose reply was lost, then a no the PC refuses, is not said to be denied', async () => {
        const reply = scriptedReplies([request('c-lost', 'ls')], [event({ type: 'done' })]);
        const speech = new FakeSpeech();
        const m = await mount(speech, reply.replies);
        const errors = [new GaiaNetworkError('http://192.168.1.20:4200', new Error('lost')), new GaiaApiError(409, 'No longer waiting.')];
        m.client.confirmTool = async () => {
            throw errors.shift() ?? new GaiaApiError(409, 'No longer waiting.');
        };
        await granted(m);
        await say(speech, 'List the files');
        await still();
        await say(speech, 'yes');
        await waitFor(() => expect(speech.spoken.map((s) => s.text)).toContain(translator('en').bare('mobileApp.error.network')));
        await still();
        await say(speech, 'no');
        await waitFor(() => expect(speech.spoken.map((s) => s.text)).toContain(translator('en').bare('mobileApp.error.httpNoDetail')));
        await flush();
        const notes = useVoiceStore.getState().log.filter((row) => row.kind === 'note').map((row) => row.text);
        for (const key of ['voice.allowed', 'voice.denied'] as const) expect(notes).not.toContain(translator('en')(key));
        expect(screen.getByText('No longer waiting.')).toBeTruthy();
        await act(async () => reply.next());
        await flush();
    });

    it.each([
        ['was cut short', request('c-3', 'ls', { args_truncated: true }), 'mobileApp.voice.tooLong' as const, 'c-3'],
        ['is still being drawn', request('c-5', Array.from({ length: 500 }, (_, i) => `echo ${i}`).join('\n')), 'mobileApp.voice.notYet' as const, 'c-5'],
    ])('a spoken yes to a request that %s is not taken, and a spoken no is', async (_, ask, line, id) => {
        const reply = scriptedReplies([ask], [event({ type: 'done' })]);
        const speech = new FakeSpeech();
        const m = await mount(speech, reply.replies);
        await granted(m);
        await say(speech, 'Do it');
        await still();
        await say(speech, 'yes');
        expect(m.client.confirmations).toEqual([]);
        expect(speech.spoken.map((s) => s.text)).toContain(translator('en').bare(line));
        await say(speech, 'no');
        expect(m.client.confirmations).toEqual([expect.objectContaining({ approved: false, confirm_id: id })]);
        await act(async () => reply.next());
        await flush();
    });

    describe('a spoken yes counts only for the request on screen since it was begun', () => {
        const onScreen = translator('en').bare('mobileApp.voice.notYet');
        const again = translator('en').bare('mobileApp.voice.answerAgain');
        const spokenLines = (speech: FakeSpeech) => speech.spoken.map((s) => s.text);
        const end = async (speech: FakeSpeech, text: string) => {
            await act(async () => speech.emitFinal(text));
            await flush();
        };
        /** A turn whose first request is `id`; `next` holds what the reply sends after it. */
        async function asked(id: string, next: StreamEvent[] = []) {
            const reply = scriptedReplies([], [request(id, 'ls')], ...(next.length ? [next] : []), [event({ type: 'done' })]);
            const speech = new FakeSpeech();
            const m = await mount(speech, reply.replies);
            await granted(m);
            await say(speech, 'List the files');
            const step = async () => {
                await act(async () => reply.next());
                await flush();
            };
            return { m, speech, step };
        }
        /** Closes the open sheet the way a tap outside it does. */
        const closeSheet = async () => {
            await act(async () => Object.values(sheetStore.getState().entries).forEach((e) => e.open && e.onClose()));
            await sheetsLeave();
        };
        const approvals = (m: Awaited<ReturnType<typeof mount>>) => m.client.confirmations.map((c) => [c.confirm_id, c.approved]);

        it('not one begun before the card came', async () => {
            const { m, speech, step } = await asked('y-1');
            await act(async () => speech.emitPartial('well'));
            await step();
            await still();
            await end(speech, 'yes');
            expect(approvals(m)).toEqual([]);
            expect(spokenLines(speech)).toContain(again);
            await still();
            await say(speech, 'yes');
            expect(approvals(m)).toEqual([['y-1', true]]);
            await step();
        });

        it('not one begun while another request was on screen', async () => {
            const { m, speech, step } = await asked('y-2', [request('y-3', 'ls -la')]);
            await step();
            await still();
            await act(async () => speech.emitPartial('well'));
            await step();
            expect(screen.getByText('ls -la')).toBeTruthy();
            await still();
            await end(speech, 'yes');
            expect(approvals(m)).toEqual([]);
            expect(spokenLines(speech)).toContain(again);
            await still();
            await say(speech, 'yes');
            expect(approvals(m)).toEqual([['y-3', true]]);
            await step();
        });

        it('not one whose beginning was never reported', async () => {
            const { m, speech, step } = await asked('y-4');
            await step();
            await still();
            await end(speech, 'yes');
            expect(approvals(m)).toEqual([]);
            expect(spokenLines(speech)).toContain(again);
            await step();
        });

        it.each([
            ['what GAIA did', 'voice-work-open'],
            ['the voice settings', 'voice-quick-open'],
        ])('not one said over %s, open or closed since', async (_, button) => {
            const id = `y-${button}`;
            const { m, speech, step } = await asked(id);
            await step();
            await still();
            await fireEvent.press(screen.getByTestId(button));
            await still();
            await say(speech, 'yes');
            expect(approvals(m)).toEqual([]);
            expect(spokenLines(speech)).toContain(onScreen);

            await act(async () => speech.emitPartial('well'));
            await closeSheet();
            await still();
            await end(speech, 'yes');
            expect(approvals(m)).toEqual([]);

            await say(speech, 'no');
            expect(approvals(m)).toEqual([[id, false]]);
            await step();
        });

        it('waits again after a sheet closes, for a tap too', async () => {
            const { m, speech, step } = await asked('y-6');
            await step();
            await still();
            await fireEvent.press(screen.getByTestId('voice-quick-open'));
            await still();
            await closeSheet();
            await fireEvent.press(screen.getByTestId('perm-allow', { includeHiddenElements: true }));
            await say(speech, 'yes');
            expect(approvals(m)).toEqual([]);
            await still();
            await say(speech, 'yes');
            expect(approvals(m)).toEqual([['y-6', true]]);
            await step();
        });

        it('not one said hands-free while a screen reader runs', async () => {
            const enabled = AccessibilityInfo.isScreenReaderEnabled as jest.Mock;
            const before = enabled.getMockImplementation();
            enabled.mockImplementation(async () => true);
            try {
                const { m, speech, step } = await asked('y-8');
                await step();
                await still();
                await say(speech, 'yes');
                expect(approvals(m)).toEqual([]);
                expect(spokenLines(speech)).toContain(translator('en').bare('mobileApp.voice.answerOnScreen'));
                await say(speech, 'no');
                expect(approvals(m)).toEqual([['y-8', false]]);
                await step();
            } finally {
                enabled.mockImplementation(before);
            }
        });

        it('not one said while the app is out of view', async () => {
            const listeners: ((state: AppStateStatus) => void)[] = [];
            // Already jest's own mock, whose behavior mockRestore would drop for the tests after this one.
            const spy = AppState.addEventListener as jest.Mock;
            const before = spy.getMockImplementation();
            spy.mockImplementation((_: string, listener: (state: AppStateStatus) => void) => {
                listeners.push(listener);
                return { remove: () => undefined };
            });
            try {
                const { m, speech, step } = await asked('y-7');
                await step();
                await still();
                await act(async () => listeners.forEach((l) => l('inactive')));
                await say(speech, 'yes');
                expect(approvals(m)).toEqual([]);
                await act(async () => listeners.forEach((l) => l('active')));
                await say(speech, 'yes');
                expect(approvals(m)).toEqual([]);
                await still();
                await say(speech, 'yes');
                expect(approvals(m)).toEqual([['y-7', true]]);
                await step();
            } finally {
                spy.mockImplementation(before);
            }
        });
    });

    it('an approval too tall for the room above the controls opens full screen, Deny fixed below it', async () => {
        const reply = scriptedReplies([request('c-4', 'ls')], [event({ type: 'done' })]);
        const speech = new FakeSpeech();
        const m = await mount(speech, reply.replies);
        await granted(m);
        await say(speech, 'List the files');
        const layout = (id: string, height: number) => fireEvent(screen.getByTestId(id), 'layout', { nativeEvent: { layout: { x: 0, y: 0, width: 288, height } } });
        await layout('voice-body', 220);
        await layout('perm-head', 60);
        await layout('perm-answers', 300);
        await still();
        expect(screen.getByTestId('perm-modal-bar')).toBeTruthy();
        expect(screen.getByTestId('perm-deny')).toBeTruthy();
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

describeNative('the line under the big button', () => {
    const hidden = { includeHiddenElements: true };
    const actions = new Proxy({}, { get: (_t, name) => (name === 'onLevels' ? () => () => undefined : () => undefined) }) as VoiceScreenActions;
    const view = (props: Partial<React.ComponentProps<typeof VoiceScreen>>) => (
        <QueryClientProvider client={new QueryClient()}>
            <ThemeProvider>
                <SheetScope>
                    <VoiceScreen actions={actions} onBackToChat={jest.fn()} onClose={jest.fn()} {...props} />
                </SheetScope>
            </ThemeProvider>
        </QueryClientProvider>
    );
    const quickTap = async () => {
        await fireEvent(screen.getByTestId('voice-big'), 'pressIn');
        await fireEvent(screen.getByTestId('voice-big'), 'pressOut');
    };
    const pass = (ms: number) => act(async () => { jest.advanceTimersByTime(ms); });
    const approval = () => <Text>Allow it?</Text>;
    beforeEach(() => useVoiceStore.setState({ ...VOICE_START, pushToTalk: true, phase: 'ptt_idle' }));
    afterEach(() => useVoiceStore.setState({ ...VOICE_START }));

    it('keeps its room while it leaves, so what is above slides down', async () => {
        await render(view({}));
        await quickTap();
        expect(screen.getByTestId('voice-hold-hint')).toBeTruthy();
        await pass(2000);
        expect(screen.queryByTestId('voice-hold-hint')).toBeNull();
        expect(screen.getByTestId('voice-hold-hint', hidden)).toBeTruthy();
        await pass(1000);
        expect(screen.queryByTestId('voice-hold-hint', hidden)).toBeNull();
    });

    it('takes and leaves its room in one step under an approval', async () => {
        await render(view({ prompt: approval }));
        await quickTap();
        expect(screen.getByTestId('voice-hold-hint')).toBeTruthy();
        await pass(2000);
        expect(screen.queryByTestId('voice-hold-hint', hidden)).toBeNull();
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

describeNative('voice mode on a cloud model not allowed yet', () => {
    const open = async (session?: Partial<Session>, active?: Partial<ActiveModel>) => {
        await AsyncStorage.clear();
        resetCloudConsentForTest();
        useComposerQueueStore.setState({ byChat: {}, drafts: {}, notSent: [] });
        useUndecidedStore.setState({ byChat: {}, gone: [] });
        useVoiceStore.setState({ ...VOICE_START });
        useConnectionStore.setState({ connection: PAIRED });
        const cloud = { id: 'c1', inference_remote: true, inference_provider: 'openai', inference_provider_name: 'OpenAI', effective_model: 'gpt', ...session } as Session;
        const { fetch, calls } = createRecordingFetch(() => streamResponse(['data: {"type":"done","message_id":9,"content":"Yes."}\n\n']));
        const { sendMessage } = createHttpClient({ baseUrl: PAIRED.baseUrl, fetch });
        const m = { ...(await mount(undefined, undefined, (client) => withCloudConsent({ ...client, sendMessage, getSession: async () => cloud, ...(active && { getActiveModel: async () => active as ActiveModel }) }, 'pc-1'))), net: calls };
        await granted(m);
        await say(m.speech, 'Read my notes');
        expect(useCloudConsentPrompt.getState().asks).toHaveLength(1);
        return m;
    };

    it('stops listening while it asks, and takes no spoken yes for the answer', async () => {
        const m = await open();
        await say(m.speech, 'yes');
        expect(m.net).toEqual([]);
        expect(useCloudConsentPrompt.getState().asks).toHaveLength(1);
        await act(async () => answerConsent(useCloudConsentPrompt.getState().asks[0]!.key, true));
        await flush();
        expect(m.net.map((c) => JSON.parse(c.body as string).message)).toEqual(['Read my notes']);
    });

    it('asks about the provider that reads images when the chat itself runs on the PC', async () => {
        const m = await open({ inference_remote: false }, { inference_remote: false, images_remote: true, images_provider: 'openai', images_provider_name: 'OpenAI' });
        expect(useCloudConsentPrompt.getState().asks[0]).toMatchObject({ forImages: { answeredHere: true }, place: { provider: 'openai' } });
        expect(m.net).toEqual([]);
        await act(async () => answerConsent(useCloudConsentPrompt.getState().asks[0]!.key, true));
        await flush();
        expect(m.net.map((c) => JSON.parse(c.body as string).message)).toEqual(['Read my notes']);
    });

    it("Cancel puts the words in the chat's message box, says so, and listens again", async () => {
        const m = await open();
        const listens = m.speech.listens.length;
        await act(async () => answerConsent(useCloudConsentPrompt.getState().asks[0]!.key, false));
        await flush();
        expect(m.net).toEqual([]);
        expect(useComposerQueueStore.getState().drafts.c1).toBe('Read my notes');
        // In the box only, not also as a Not sent row.
        expect(useComposerQueueStore.getState().byChat.c1 ?? []).toEqual([]);
        expect(useUndecidedStore.getState().byChat.c1 ?? []).toEqual([]);
        expect(useVoiceStore.getState().log.at(-1)?.text).toBe(translator('en')('mobileApp.cloudConsent.voiceNotSent'));
        expect(m.speech.listens.length).toBe(listens + 1);
    });

    it.each([
        ['the app is killed', () => undefined],
        ['the phone moves to another PC', () => useConnectionStore.setState({ connection: { ...PAIRED, pcId: 'pc-2' } })],
    ])('keeps the words for that PC when %s while it asks', async (_what, leave) => {
        const stopKeeping = keepUnsent();
        const { result } = await renderHook(() => useDropPcDataOnChange(), {
            wrapper: ({ children }: { children: React.ReactNode }) => <QueryClientProvider client={new QueryClient()}>{children}</QueryClientProvider>,
        });
        expect(result.current).toBeUndefined();
        const m = await open();
        await act(async () => leave());
        await flush();
        expect(m.net).toEqual([]);
        // What the next launch, or coming back to this PC, reads.
        expect((await readUnsent('pc-1')).undecided).toEqual({ c1: [expect.objectContaining({ text: 'Read my notes' })] });
        await act(async () => stopKeeping());
        await act(async () => dropAllTurns());
    });
});
