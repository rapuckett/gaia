// Copyright(C) 2026 Advanced Micro Devices, Inc. All rights reserved.
// SPDX-License-Identifier: MIT

import { agentEventToStep } from '@webui/utils/streamSteps.core';
import { FOLLOW_UP_MS } from '@webui/voice/conversationRules.core';
import type { VoiceTurnTap } from '@webui/voice/turnTap.core';

import type { StreamEvent, VoiceSettings, VoiceStatus } from '@/api/client.types';
import { GaiaError } from '@/api/errors';
import { translator } from '@/i18n/useT';
import { useVoiceStore, VOICE_START } from '@/state/voice';
import { VoiceReplyInvalidError } from '@webui/utils/voiceReply.core';

import { FakeVoiceNative, voiceRejection } from './fakeVoiceNative';
import { createVoiceLoop, feedTap, STANDBY_PAUSE_MS, type VoiceLoopDeps } from './voiceLoop';
import { openOutcome } from '../../../modules/gaia-transport/voice';

const en = translator('en');

// The full shape the PC sends; the strict validator rejects replies without volume, chime and wake_word.
const STATUS: VoiceStatus = {
    asr_model: 'Moonshine-Tiny-Streaming',
    captions: true,
    language: 'en',
    models: [
        { id: 'Moonshine-Tiny-Streaming', purpose: 'transcription', downloaded: true, size_gb: 0.15 },
        { id: 'kokoro-v1', purpose: 'tts', downloaded: true, size_gb: 0.34 },
    ],
    ready: true,
    silence_ms: 700,
    speaks: true,
    status_updates: true,
    tts_model: 'kokoro-v1',
    turn_taking: 'hands_free',
    volume: 80,
    chime: true,
    wake_word: false,
} as VoiceStatus;

const SETTINGS: VoiceSettings = {
    language: null,
    asr_model: 'auto',
    turn_taking: 'hands_free',
    silence_ms: 700,
    status_updates: true,
    captions: true,
    wake_word: false,
    volume: 80,
    chime: true,
} as VoiceSettings;

const TARGET = { pcId: 'pc-1', url: 'wss://192.168.1.20:4443/api/voice/session' };

interface Rig {
    engine: FakeVoiceNative;
    loop: ReturnType<typeof createVoiceLoop>;
    deps: VoiceLoopDeps;
    taps: VoiceTurnTap[];
    sent: string[];
    answers: boolean[];
    stops: number;
    awake: boolean[];
    haptics: number;
    announced: string[];
    feed(...events: StreamEvent[]): void;
}

function rig(over: { status?: Partial<VoiceStatus>; settings?: Partial<VoiceSettings>; deps?: Partial<VoiceLoopDeps>; busy?: boolean } = {}): Rig {
    const engine = new FakeVoiceNative();
    const r = { engine, taps: [], sent: [], answers: [], stops: 0, awake: [], haptics: 0, announced: [] } as unknown as Rig;
    let permissionOpen = false;
    const deps: VoiceLoopDeps = {
        engine,
        chatId: 'chat-1',
        target: TARGET,
        host: {
            sendTurn: (text, tap) => {
                if (over.busy) return false;
                r.sent.push(text);
                r.taps.push(tap);
                return true;
            },
            stopTurn: () => {
                r.stops += 1;
            },
            answerPermission: (allow) => {
                if (!permissionOpen) return false;
                r.answers.push(allow);
                return true;
            },
        },
        readStatus: jest.fn(async () => ({ ...STATUS, ...over.status }) as VoiceStatus),
        readSettings: jest.fn(async () => ({ ...SETTINGS, ...over.settings }) as VoiceSettings),
        saveSettings: jest.fn(async (change) => ({ ...SETTINGS, ...over.settings, ...change }) as VoiceSettings),
        downloadModel: jest.fn(async () => undefined),
        t: en,
        buildStep: (event, ref) => agentEventToStep(event, ref, en),
        keepAwake: (on) => r.awake.push(on),
        haptic: () => {
            r.haptics += 1;
        },
        announce: (text) => r.announced.push(text),
        onNetworkFailure: jest.fn(),
        onRevoked: jest.fn(),
        ...over.deps,
    };
    r.engine = engine;
    r.deps = deps;
    r.loop = createVoiceLoop(deps);
    r.feed = (...events) => {
        const tap = r.taps.at(-1);
        if (!tap) throw new Error('no turn is running');
        for (const e of events) {
            if (e.type === 'permission_request') permissionOpen = true;
            if (e.type === 'tool_result' || e.type === 'done') permissionOpen = false;
            feedTap(tap, e);
        }
    };
    return r;
}

async function settle(): Promise<void> {
    for (let i = 0; i < 5; i++) await jest.advanceTimersByTimeAsync(0);
}

async function started(r: Rig): Promise<void> {
    r.loop.start();
    await settle();
    r.engine.server({ type: 'ready', speech: true });
}

const state = () => useVoiceStore.getState();
const speaks = (r: Rig) => r.engine.sent.filter((s) => s.message.type === 'speak').map((s) => s.message.text);
const chunk = (content: string): StreamEvent => ({ type: 'chunk', content }) as StreamEvent;
const done = (extra: Partial<StreamEvent> = {}): StreamEvent => ({ type: 'done', ...extra }) as StreamEvent;

let current: Rig | null = null;
const make = (...args: Parameters<typeof rig>) => (current = rig(...args));

beforeEach(() => {
    jest.useFakeTimers({ doNotFake: ['nextTick', 'queueMicrotask'] });
    useVoiceStore.setState({ ...VOICE_START });
});
afterEach(() => {
    current?.loop.close();
    current = null;
    jest.useRealTimers();
});

describe('the voice loop on the phone', () => {
    it('opens a voice session on the paired PC and goes warming → listening → thinking → speaking → listening', async () => {
        const r = make();
        r.loop.start();
        expect(state().phase).toBe('warming');
        await settle();
        expect(r.engine.opened[0]).toMatchObject({ pcId: 'pc-1', url: TARGET.url, purpose: 'voice', language: 'en', volume: 0.8, muted: false });
        r.engine.server({ type: 'ready', speech: true });
        expect(state().phase).toBe('listening');

        r.engine.server({ type: 'speech_started' });
        r.engine.server({ type: 'partial', text: 'what is' });
        expect(state()).toMatchObject({ heard: 'what is', heardPartial: true });
        r.engine.server({ type: 'speech_stopped' });
        expect(state().phase).toBe('thinking');
        r.engine.server({ type: 'final', text: 'What is the weather?' });
        expect(r.sent).toEqual(['What is the weather?']);
        expect(state()).toMatchObject({ phase: 'thinking', turnRunning: true, heardPartial: false });

        r.feed(chunk('<spoken>It is sunny.</spoken>\n\n**High** of 72.'));
        expect(speaks(r)).toEqual(['It is sunny.']);
        expect(r.engine.sent.some((s) => s.message.type === 'speak_end')).toBe(true);
        expect(state().log.find((row) => row.kind === 'answer')?.text).toBe('**High** of 72.');

        r.engine.server({ type: 'speaking', kind: 'spoken' });
        r.engine.server({ type: 'spoken_piece', kind: 'spoken', text: 'It is sunny.' });
        r.engine.speech(2400);
        expect(state().phase).toBe('speaking');
        r.engine.play(1200);
        expect(state().caption).toMatchObject({ text: 'It is sunny.', lit: 1 });
        r.feed(done());
        expect(state().turnRunning).toBe(false);
        expect(state().phase).toBe('speaking');
        r.engine.server({ type: 'speaking_done' });
        r.engine.play(1200);
        expect(state().phase).toBe('listening');
        expect(state().caption?.lit).toBe(Infinity);
    });

    it('an answer with no spoken block speaks the fixed line', async () => {
        const r = make();
        await started(r);
        r.engine.server({ type: 'final', text: 'list my files' });
        r.feed(chunk('Here are your files.'), done());
        expect(speaks(r)).toEqual([en('voice.missingSpoken')]);
    });

    it('a commentary line is spoken as status only with status updates on', async () => {
        const on = make();
        await started(on);
        on.engine.server({ type: 'final', text: 'find invoices' });
        on.feed({ type: 'commentary', content: 'Looking in Downloads.' } as StreamEvent);
        expect(on.engine.sent.find((s) => s.message.type === 'speak')?.message).toEqual({ type: 'speak', text: 'Looking in Downloads.', kind: 'status' });
        on.loop.close();

        const off = make({ status: { status_updates: false } });
        await started(off);
        off.engine.server({ type: 'final', text: 'find invoices' });
        off.feed({ type: 'commentary', content: 'Looking in Downloads.' } as StreamEvent);
        expect(speaks(off)).toEqual([]);
    });

    it('barge-in: the server takes the floor, and the big button flushes here and sends interrupt', async () => {
        const r = make();
        await started(r);
        r.engine.server({ type: 'final', text: 'tell me a story' });
        r.feed(chunk('<spoken>Once upon a time'));
        r.engine.server({ type: 'speaking', kind: 'spoken' });
        r.engine.speech(48_000);
        r.engine.server({ type: 'duck', on: true });
        expect(state().phase).toBe('speaking');
        r.engine.server({ type: 'barge_in' });
        expect(state().phase).toBe('listening');

        r.engine.server({ type: 'speaking', kind: 'spoken' });
        r.loop.primaryAction();
        expect(r.engine.interrupts).toEqual([r.engine.current]);
        expect(state().phase).toBe('thinking');
    });

    it('mute stops capture, so the mic indicator goes off; unmute turns it back on', async () => {
        const r = make();
        await started(r);
        expect(r.engine.capturing()).toBe(true);
        r.loop.toggleMute();
        expect(r.engine.capturing()).toBe(false);
        expect(state()).toMatchObject({ muted: true, phase: 'paused', pausedBy: 'user' });
        expect(r.announced).toEqual([en('voice.state.paused')]);
        r.loop.toggleMute();
        expect(r.engine.capturing()).toBe(true);
        expect(state()).toMatchObject({ muted: false, phase: 'listening' });
    });

    it('an idle Listening stays Listening: there is no silence timeout', async () => {
        const r = make();
        await started(r);
        await jest.advanceTimersByTimeAsync(30 * 60_000);
        expect(state().phase).toBe('listening');
    });

    it.each(['background', 'interruption', 'route'] as const)('a %s pause stays paused until a tap, which opens a new session', async (reason) => {
        const r = make();
        await started(r);
        r.engine.server({ type: 'final', text: 'hello' });
        r.feed(chunk('<spoken>Hi.</spoken>'), done());
        expect(r.awake.at(-1)).toBe(true);
        r.engine.pause(reason);
        expect(state()).toMatchObject({ phase: 'paused', pausedBy: reason });
        expect(r.awake.at(-1)).toBe(false);
        expect(r.announced).toEqual([en('voice.state.paused')]);
        await jest.advanceTimersByTimeAsync(10 * 60_000);
        expect(state().phase).toBe('paused');
        expect(r.engine.opened).toHaveLength(1);

        r.loop.primaryAction();
        expect(state().phase).toBe('warming');
        await settle();
        expect(r.engine.opened).toHaveLength(2);
        // What was on screen stays through the new session.
        expect(state().log.some((row) => row.kind === 'user' && row.text === 'hello')).toBe(true);
        r.engine.server({ type: 'ready', speech: true });
        expect(state().phase).toBe('listening');
    });

    it('a pause that lost the mic (in a call) shows the phone-worded mic_busy card', async () => {
        const r = make();
        await started(r);
        r.engine.pause('interruption', 'mic_busy');
        expect(state().error).toMatchObject({ code: 'mic_busy' });
        expect(r.announced).toEqual([en('mobileApp.voice.error.mic_busy')]);
    });

    it('keeps the screen awake while open and not paused', async () => {
        const r = make();
        await started(r);
        expect(r.awake).toEqual([true]);
        r.loop.primaryAction();
        expect(r.awake).toEqual([true, false]);
        r.loop.primaryAction();
        expect(r.awake).toEqual([true, false, true]);
        r.loop.close();
        expect(r.awake).toEqual([true, false, true, false]);
    });

    it('announces only pauses, errors and approvals, never listening, thinking or speaking', async () => {
        const r = make();
        await started(r);
        r.engine.server({ type: 'final', text: 'hello' });
        r.engine.server({ type: 'speaking', kind: 'spoken' });
        r.feed(chunk('<spoken>Hi.</spoken>'), done());
        expect(r.announced).toEqual([]);
    });

    describe('the earcon haptic', () => {
        it('comes with each heard utterance in hands-free, only with the tone on', async () => {
            const on = make();
            await started(on);
            on.engine.server({ type: 'final', text: 'hello' });
            expect(on.haptics).toBe(1);
            on.loop.close();

            const off = make({ status: { chime: false } });
            await started(off);
            off.engine.server({ type: 'final', text: 'hello' });
            expect(off.haptics).toBe(0);
        });

        it('comes at end of speech in push to talk', async () => {
            const r = make({ status: { turn_taking: 'push_to_talk' } });
            await started(r);
            r.engine.server({ type: 'speech_stopped' });
            expect(r.haptics).toBe(1);
        });
    });

    it('push to talk: captures only while held, and release commits', async () => {
        const r = make({ status: { turn_taking: 'push_to_talk' } });
        await started(r);
        expect(r.engine.opened[0]?.muted).toBe(true);
        expect(state().phase).toBe('ptt_idle');
        r.loop.holdStart();
        expect(r.engine.capturing()).toBe(true);
        expect(state()).toMatchObject({ holding: true, phase: 'listening' });
        r.loop.holdEnd();
        expect(r.engine.capturing()).toBe(false);
        expect(r.engine.sent.at(-1)?.message).toEqual({ type: 'commit' });
        expect(state().phase).toBe('thinking');
        expect(r.haptics).toBe(2);
    });

    describe('the wake word (VOX-18)', () => {
        it('goes to standby after the follow-up window, ignores talk without the name, and wakes on it', async () => {
            const r = make({ status: { wake_word: true } });
            await started(r);
            await jest.advanceTimersByTimeAsync(FOLLOW_UP_MS);
            expect(state().standby).toBe(true);

            r.engine.server({ type: 'final', text: 'what time is it' });
            expect(r.sent).toEqual([]);
            expect(state().caption?.text).toBe(en('voice.sayName'));

            r.engine.server({ type: 'final', text: 'Hey GAIA' });
            expect(state().standby).toBe(false);
            expect(speaks(r)).toEqual([en('voice.standbyOff')]);

            await jest.advanceTimersByTimeAsync(FOLLOW_UP_MS);
            r.engine.server({ type: 'final', text: "hey GAIA, what's the time" });
            expect(r.sent).toEqual(["what's the time"]);
        });

        it('a quiet request goes to standby and says so', async () => {
            const r = make({ status: { wake_word: true } });
            await started(r);
            r.engine.server({ type: 'final', text: 'GAIA, go to sleep' });
            expect(state().standby).toBe(true);
            expect(speaks(r)).toEqual([en('voice.standbyOn')]);
        });

        it('with the wake word off there is never a standby', async () => {
            const r = make({ status: { wake_word: false } });
            await started(r);
            await jest.advanceTimersByTimeAsync(FOLLOW_UP_MS * 3);
            expect(state().standby).toBe(false);
        });

        it('pauses after 5 minutes in standby, mic off, and says why; hearing the name first restarts the clock', async () => {
            const r = make({ status: { wake_word: true } });
            await started(r);
            await jest.advanceTimersByTimeAsync(FOLLOW_UP_MS);
            await jest.advanceTimersByTimeAsync(STANDBY_PAUSE_MS - 1000);
            r.engine.server({ type: 'final', text: 'Hey GAIA' });
            await jest.advanceTimersByTimeAsync(FOLLOW_UP_MS);
            expect(state().standby).toBe(true);
            await jest.advanceTimersByTimeAsync(STANDBY_PAUSE_MS - 1000);
            expect(state().phase).toBe('listening');

            await jest.advanceTimersByTimeAsync(1000);
            expect(state()).toMatchObject({ phase: 'paused', pausedBy: 'standby' });
            expect(r.engine.capturing()).toBe(false);
            expect(r.awake.at(-1)).toBe(false);
            expect(r.announced).toEqual([en('mobileApp.voice.standbyPaused')]);

            // Only a tap brings it back.
            await jest.advanceTimersByTimeAsync(STANDBY_PAUSE_MS);
            expect(state().phase).toBe('paused');
            r.loop.primaryAction();
            expect(r.engine.capturing()).toBe(true);
            expect(state().phase).toBe('listening');
        });
    });

    describe('approvals asked aloud (VOX-13)', () => {
        async function asking(): Promise<Rig> {
            const r = make();
            await started(r);
            r.engine.server({ type: 'final', text: 'delete the old logs' });
            r.feed({ type: 'permission_request', tool: 'run_shell_command', confirm_id: 'c1' } as unknown as StreamEvent);
            return r;
        }

        it('asks yes or no out loud, expects an answer, and is announced once', async () => {
            const r = await asking();
            expect(speaks(r)).toEqual([en('voice.askYesNo')]);
            expect(r.engine.sent.find((s) => s.message.type === 'expect')?.message).toEqual({ type: 'expect', on: true });
            expect(r.announced).toEqual([en('voice.askYesNo')]);
        });

        it('a spoken yes allows, a no denies, anything else asks again and keeps waiting', async () => {
            const r = await asking();
            r.engine.server({ type: 'final', text: 'hmm, let me think' });
            expect(speaks(r).at(-1)).toBe(en('voice.yesOrNo'));
            expect(r.answers).toEqual([]);
            r.engine.server({ type: 'final', text: 'yes, go ahead' });
            expect(r.answers).toEqual([true]);
            expect(state().log.at(-1)).toMatchObject({ kind: 'note', text: en('voice.allowed') });
            expect(r.engine.sent.filter((s) => s.message.type === 'expect').at(-1)?.message).toEqual({ type: 'expect', on: false });

            const n = await asking();
            n.engine.server({ type: 'final', text: 'no' });
            expect(n.answers).toEqual([false]);
            expect(state().log.at(-1)).toMatchObject({ kind: 'note', text: en('voice.denied') });
        });

        it('a question card is answered on screen, with voice.needsYou', async () => {
            const r = make();
            await started(r);
            r.engine.server({ type: 'final', text: 'book a table' });
            r.feed({ type: 'needs_input', request_id: 'q1' } as unknown as StreamEvent);
            expect(speaks(r)).toEqual([en('voice.needsYou')]);
            expect(r.engine.sent.some((s) => s.message.type === 'expect')).toBe(false);
        });
    });

    describe('talking while GAIA works (VOX-21)', () => {
        it('drops backchannels, queues other talk, and a stop word stops the turn and sends what follows', async () => {
            const r = make();
            await started(r);
            r.engine.server({ type: 'final', text: 'draw a dog' });
            r.engine.server({ type: 'final', text: 'mhm' });
            expect(state().log.filter((row) => row.kind === 'user')).toHaveLength(1);

            r.engine.server({ type: 'final', text: 'no, wait, make it a cat' });
            expect(r.stops).toBe(1);
            expect(r.engine.interrupts).toHaveLength(1);
            r.feed(done({ cancelled: true } as Partial<StreamEvent>));
            // Stopped by the user's own words: that turn follows, with no "Stopped." note.
            expect(state().log.some((row) => row.kind === 'note' && row.text === en('voice.stopped'))).toBe(false);
            expect(r.sent).toEqual(['draw a dog', 'make it a cat']);

            r.engine.server({ type: 'final', text: 'and make it orange' });
            expect(r.sent).toHaveLength(2);
            r.feed(chunk('<spoken>Done.</spoken>'), done());
            expect(r.sent).toEqual(['draw a dog', 'make it a cat', 'and make it orange']);
        });

        it('a turn that fails says so', async () => {
            const r = make();
            await started(r);
            r.engine.server({ type: 'final', text: 'hello' });
            r.feed({ type: 'error', content: 'boom' } as StreamEvent);
            expect(state().log.at(-1)).toMatchObject({ kind: 'note', text: en('voice.turnFailed') });
            expect(state().turnRunning).toBe(false);
        });

        it('talk while a typed turn runs waits for it', async () => {
            const r = make({ busy: true });
            await started(r);
            r.engine.server({ type: 'final', text: 'and add a summary' });
            expect(state().turnRunning).toBe(false);
            expect(r.sent).toEqual([]);
        });
    });

    it('re-reads the settings after a tool result and applies them live (VOX-20)', async () => {
        const r = make();
        await started(r);
        r.deps.readSettings = jest.fn(async () => ({ ...SETTINGS, volume: 40, chime: false, wake_word: true, captions: false }) as VoiceSettings);
        r.engine.server({ type: 'final', text: 'speak quieter' });
        r.feed(
            { type: 'tool_start', tool: 'set_voice_setting', tool_args: { name: 'volume', value: 40 } } as unknown as StreamEvent,
            { type: 'tool_result', summary: 'Volume is 40.', success: true } as unknown as StreamEvent,
        );
        await settle();
        expect(r.deps.readSettings).toHaveBeenCalled();
        expect(r.engine.volumes.at(-1)).toEqual({ id: r.engine.current, volume: 0.4 });
        expect(state().status).toMatchObject({ volume: 40, chime: false, wake_word: true, captions: false });
        expect(state().captions).toBe(false);
        expect(r.engine.opened).toHaveLength(1);
    });

    it('a settings reply missing a field shows the settings_invalid card with the field names', async () => {
        const invalid = new GaiaError('mobileApp.yourPc.voice.error.settings_invalid.body', { fields: 'volume, chime' }, { cause: new VoiceReplyInvalidError('status', ['volume', 'chime']) });
        const r = make({ deps: { readStatus: jest.fn(async () => Promise.reject(invalid)) } });
        r.loop.start();
        await settle();
        expect(state().error).toEqual({ code: 'settings_invalid', detail: 'volume, chime' });
        expect(r.engine.opened).toHaveLength(0);
    });

    it('English-only languages caption instead of speaking (VOX-17)', async () => {
        const r = make({ status: { speaks: false, language: 'ar' } });
        await started(r);
        expect(r.engine.opened[0]?.language).toBe('ar');
        expect(state().captions).toBe(true);
        r.loop.setCaptions(false);
        expect(state().captions).toBe(true);
        r.engine.server({ type: 'final', text: 'مرحبا' });
        r.feed(chunk('<spoken>Hi.</spoken>'), done());
        expect(speaks(r)).toEqual([]);
        expect(state().caption).toMatchObject({ text: 'Hi.', lit: Infinity });
    });

    it('a connection that is not a paired PC shows "Voice needs a paired PC"', async () => {
        const r = make({ deps: { target: null } });
        r.loop.start();
        await settle();
        expect(state().error).toEqual({ code: 'needs_paired_pc' });
        expect(r.announced).toEqual([en('mobileApp.voice.needsPairedPc')]);
    });

    it('missing speech models stop before the socket opens, naming them', async () => {
        const r = make({ status: { ready: false, error_code: 'model_missing', models: [{ id: 'kokoro-v1', purpose: 'tts', downloaded: false, size_gb: 0.34 }] } as Partial<VoiceStatus> });
        r.loop.start();
        await settle();
        expect(state().error).toEqual({ code: 'model_missing', detail: 'kokoro-v1' });
        expect(r.engine.opened).toHaveLength(0);
        r.deps.readStatus = jest.fn(async () => STATUS);
        await r.loop.downloadModel('kokoro-v1');
        await settle();
        expect(r.deps.downloadModel).toHaveBeenCalledWith('kokoro-v1');
        expect(state().error).toBeNull();
        expect(r.engine.opened).toHaveLength(1);
    });

    describe('native open and close codes map to the web failures', () => {
        it.each([
            ['mic_denied', { kind: 'failure', failure: { code: 'mic_denied' }, networkFailure: false }],
            ['mic_missing', { kind: 'failure', failure: { code: 'mic_missing' }, networkFailure: false }],
            ['mic_busy', { kind: 'failure', failure: { code: 'mic_busy' }, networkFailure: false }],
            ['network', { kind: 'failure', failure: { code: 'session_lost' }, networkFailure: true }],
            ['something_new', { kind: 'failure', failure: { code: 'bad_request' }, networkFailure: false }],
            ['session_lost', { kind: 'failure', failure: { code: 'session_lost' }, networkFailure: false }],
            ['pin_mismatch', { kind: 'pin_mismatch' }],
            ['not_paired', { kind: 'repair', code: 'not_paired' }],
            ['origin_mismatch', { kind: 'repair', code: 'origin_mismatch' }],
            ['keychain', { kind: 'repair', code: 'keychain' }],
            ['refused', { kind: 'check_status' }],
            ['paused', { kind: 'paused' }],
            ['aborted', { kind: 'aborted' }],
        ])('%s', (code, outcome) => {
            expect(openOutcome(voiceRejection(code))).toMatchObject(outcome);
        });

        it.each(['refused', 'pin_mismatch', 'not_paired'])('a %s open re-reads the status through the pinned path, then shows session_lost', async (code) => {
            const r = make();
            r.engine.openError = voiceRejection(code);
            r.loop.start();
            await settle();
            expect(r.deps.readStatus).toHaveBeenCalledTimes(2);
            expect(state().error?.code).toBe('session_lost');
        });

        it('a network failure tells the connection layer, and shows the phone-worded session_lost', async () => {
            const r = make();
            r.engine.openError = voiceRejection('network');
            r.loop.start();
            await settle();
            expect(r.deps.onNetworkFailure).toHaveBeenCalled();
            expect(r.announced).toEqual([en('mobileApp.voice.error.session_lost')]);
        });

        it('a close 1008 mid-session is a revoked phone', async () => {
            const r = make();
            await started(r);
            r.engine.end({ code: 1008, reason: 'revoked' });
            expect(r.deps.onRevoked).toHaveBeenCalled();
            expect(state().error?.code).toBe('session_lost');
        });

        it("only tts_failed keeps the session going", async () => {
            const r = make();
            await started(r);
            r.engine.server({ type: 'error', code: 'tts_failed', message: 'kokoro down' });
            expect(state().error).toBeNull();
            expect(state().log.at(-1)).toMatchObject({ kind: 'note', text: en('voice.error.tts_failed') });
            r.engine.end({ code: 1000, reason: '', error: 'asr_failed', message: 'recognizer crashed' });
            expect(state()).toMatchObject({ error: { code: 'asr_failed' }, phase: 'paused' });
        });
    });

    it('closing gives the audio back: the engine closes the session (and sends stop)', async () => {
        const r = make();
        await started(r);
        const id = r.engine.current;
        r.loop.close();
        await settle();
        expect(r.engine.closed).toEqual([id]);
        expect(state().open).toBe(false);
    });
});
