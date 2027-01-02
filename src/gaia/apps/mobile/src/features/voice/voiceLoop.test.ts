// Copyright(C) 2026 Advanced Micro Devices, Inc. All rights reserved.
// SPDX-License-Identifier: MIT

import { agentEventToStep } from '@webui/utils/streamSteps.core';
import { VoiceReplyInvalidError } from '@webui/utils/voiceReply.core';
import { FOLLOW_UP_MS } from '@webui/voice/conversationRules.core';
import type { VoiceTurnTap } from '@webui/voice/turnTap.core';

import type { StreamEvent, VoiceSettings } from '@/api/client.types';
import { GaiaError } from '@/api/errors';
import { soundOn } from '@/features/audio/appSound';
import { translator } from '@/i18n/useT';
import { useVoiceStore, VOICE_START } from '@/state/voice';

import { FakeSpeech } from './fakeSpeech';
import { ANSWER_TAIL_MS, createVoiceLoop, ECHO_TAIL_MS, ENDPOINT_FLOOR_MS, feedTap, OFFLINE_VOICE_SETTINGS, splitSentences, STANDBY_PAUSE_MS, type VoiceLoopDeps } from './voiceLoop';

const en = translator('en');
const line = (key: Parameters<typeof en.bare>[0]) => en.bare(key);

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

interface Rig {
    speech: FakeSpeech;
    loop: ReturnType<typeof createVoiceLoop>;
    deps: VoiceLoopDeps;
    taps: VoiceTurnTap[];
    sent: string[];
    answers: boolean[];
    stops: number;
    awake: boolean[];
    haptics: number;
    announced: string[];
    screenReader: boolean;
    /** Opens or closes the request on screen, without a word to voice mode. */
    request(open: boolean): void;
    feed(...events: StreamEvent[]): void;
}

function rig(over: { settings?: Partial<VoiceSettings>; deps?: Partial<VoiceLoopDeps>; busy?: boolean; speech?: FakeSpeech } = {}): Rig {
    const speech = over.speech ?? new FakeSpeech();
    speech.holdSpeech = true;
    const r = { speech, taps: [], sent: [], answers: [], stops: 0, awake: [], haptics: 0, announced: [], screenReader: false } as unknown as Rig;
    let permissionOpen = false;
    const deps: VoiceLoopDeps = {
        speech,
        chatId: 'chat-1',
        tag: 'en-US',
        voice: () => ({ voiceId: 'fake.en-US.ava', rate: 1 }),
        host: {
            sendTurn: (text, tap) => {
                if (over.busy) return false;
                r.sent.push(text);
                r.taps.push(tap);
                return true;
            },
            running: () => !!over.busy,
            stopTurn: () => {
                r.stops += 1;
            },
            answerPermission: (allow, settled) => {
                if (!permissionOpen) return false;
                r.answers.push(allow);
                settled(null);
                return true;
            },
            allowable: () => (permissionOpen ? 'c1' : null),
            screenReader: () => r.screenReader,
            notAllowed: () => (permissionOpen ? 'mobileApp.voice.notYet' : false),
        },
        readSettings: jest.fn(async () => ({ ...SETTINGS, ...over.settings }) as VoiceSettings),
        saveSettings: jest.fn(async (change) => ({ ...SETTINGS, ...over.settings, ...change }) as VoiceSettings),
        t: en,
        buildStep: (event, ref) => agentEventToStep(event, ref, en),
        keepAwake: (on) => r.awake.push(on),
        haptic: () => {
            r.haptics += 1;
        },
        announce: (text) => r.announced.push(text),
        ...over.deps,
    };
    r.deps = deps;
    r.request = (open) => {
        permissionOpen = open;
    };
    r.loop = createVoiceLoop(deps);
    r.feed = (...events) => {
        const tap = r.taps.at(-1);
        if (!tap) throw new Error('no turn is running');
        for (const e of events) {
            if (e.type === 'permission_request') permissionOpen = true;
            if (e.type === 'tool_result' || e.type === 'done') permissionOpen = false;
            feedTap(tap, e, deps.t);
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
}

/** The user says `text`: the recognizer hears it and ends the utterance. */
async function hear(r: Rig, text: string): Promise<void> {
    r.speech.emitPartial(text);
    r.speech.emitFinal(text);
    await settle();
}

/** GAIA finishes what it is saying, and its voice has left the room. */
async function quiet(r: Rig): Promise<void> {
    r.speech.finishSpeaking(true);
    await jest.advanceTimersByTimeAsync(ANSWER_TAIL_MS);
}

const state = () => useVoiceStore.getState();
const spoken = (r: Rig) => r.speech.spoken.map((s) => s.text);
const stopNotes = () => state().log.filter((row) => row.kind === 'note' && row.text === en('voice.stopped'));
const chunk = (content: string): StreamEvent => ({ type: 'chunk', content }) as StreamEvent;
const done = (extra: Partial<StreamEvent> = {}): StreamEvent => ({ type: 'done', ...extra }) as StreamEvent;

let current: Rig | null = null;
const make = (...args: Parameters<typeof rig>) => (current = rig(...args));

// Each test starts later than the last one ended, as real time does: when the app last made a sound outlives a test.
let clock = Date.UTC(2026, 0, 1);

beforeEach(() => {
    clock += 60 * 60_000;
    jest.useFakeTimers({ doNotFake: ['nextTick', 'queueMicrotask'], now: clock });
    useVoiceStore.setState({ ...VOICE_START });
});
afterEach(() => {
    current?.loop.close();
    current = null;
    jest.useRealTimers();
});

describe('splitSentences', () => {
    it('cuts whole sentences off the front and keeps the rest for later', () => {
        expect(splitSentences('It is sunny. The high is')).toEqual({ sentences: ['It is sunny.'], rest: 'The high is' });
        expect(splitSentences('Really?! "Yes." Then')).toEqual({ sentences: ['Really?!', '"Yes."'], rest: 'Then' });
        expect(splitSentences('No end yet')).toEqual({ sentences: [], rest: 'No end yet' });
    });
});

describe('the voice loop on the phone', () => {
    it("goes listen → send → speak → listen on the phone's own recognizer and voice", async () => {
        const r = make();
        r.loop.start();
        expect(state().phase).toBe('warming');
        await settle();
        expect(r.speech.listens).toEqual([{ tag: 'en-US', partials: true }]);
        expect(state().phase).toBe('listening');

        r.speech.emitPartial('what is');
        expect(state()).toMatchObject({ heard: 'what is', heardPartial: true });
        r.speech.emitFinal('What is the weather?');
        await settle();
        expect(r.sent).toEqual(['What is the weather?']);
        expect(state()).toMatchObject({ phase: 'thinking', turnRunning: true, heardPartial: false });
        // Listening again at once, so GAIA can be interrupted.
        expect(r.speech.listens).toHaveLength(2);

        r.feed(chunk('<spoken>It is sunny. The high'));
        expect(spoken(r)).toEqual(['It is sunny.']);
        expect(r.speech.spoken[0]).toMatchObject({ tag: 'en-US', voiceId: 'fake.en-US.ava', rate: 1 });
        await settle();
        expect(state().phase).toBe('speaking');
        r.feed(chunk(' is 72.</spoken>\n\n**High** of 72.'));
        await settle();
        expect(spoken(r)).toEqual(['It is sunny.', 'The high is 72.']);
        expect(state().log.find((row) => row.kind === 'answer')?.text).toBe('**High** of 72.');

        r.speech.finishSpeaking();
        expect(state().caption).toMatchObject({ text: 'It is sunny. The high is 72.', lit: 3 });
        r.feed(done());
        expect(state().turnRunning).toBe(false);
        expect(state().phase).toBe('speaking');
        r.speech.finishSpeaking();
        await settle();
        expect(state().phase).toBe('listening');
        expect(state().caption?.lit).toBe(Infinity);
    });

    it('a pause after speech ends the utterance, hands-free', async () => {
        const r = make();
        await started(r);
        r.speech.emitPartial('turn on the lights');
        await jest.advanceTimersByTimeAsync(ENDPOINT_FLOOR_MS - 10);
        expect(r.speech.stops).toBe(0);
        r.speech.emitPartial('turn on the lights please');
        await jest.advanceTimersByTimeAsync(ENDPOINT_FLOOR_MS);
        await settle();
        expect(r.speech.stops).toBe(1);
        expect(r.sent).toEqual(['turn on the lights please']);
    });

    it('an answer with no spoken block speaks the fixed line', async () => {
        const r = make();
        await started(r);
        await hear(r, 'list my files');
        r.feed(chunk('Here are your files.'), done());
        expect(spoken(r)).toEqual([line('voice.missingSpoken')]);
    });

    it('a commentary line is spoken as status only with status updates on', async () => {
        const on = make();
        await started(on);
        await hear(on, 'find invoices');
        on.feed({ type: 'commentary', content: 'Looking in Downloads.' } as StreamEvent);
        expect(spoken(on)).toEqual(['Looking in Downloads.']);
        on.loop.close();

        const off = make({ settings: { status_updates: false } });
        await started(off);
        await hear(off, 'find invoices');
        off.feed({ type: 'commentary', content: 'Looking in Downloads.' } as StreamEvent);
        expect(spoken(off)).toEqual([]);
    });

    it('barge-in: talking over GAIA stops its voice and the rest of that reply; the big button does too', async () => {
        const r = make();
        await started(r);
        await hear(r, 'tell me a story');
        r.feed(chunk('<spoken>Once upon a time there was a phone. '));
        await settle();
        expect(state().phase).toBe('speaking');
        // One word could be GAIA's own voice coming back through the mic.
        r.speech.emitPartial('hmm');
        expect(r.speech.stopSpeakingCalls).toBe(0);
        r.speech.emitPartial('wait a second');
        expect(r.speech.stopSpeakingCalls).toBe(1);
        expect(r.speech.isSpeaking).toBe(false);
        expect(state().phase).toBe('listening');
        r.feed(chunk('It lived in a pocket. '));
        expect(spoken(r)).toEqual(['Once upon a time there was a phone.']);

        r.speech.emitFinal('');
        await settle();
        await hear(r, 'another one');
        r.feed(done({ cancelled: true } as Partial<StreamEvent>));
        r.feed(chunk('<spoken>A second story. '));
        await settle();
        r.loop.primaryAction();
        expect(r.speech.stopSpeakingCalls).toBe(2);
        expect(state().phase).toBe('thinking');
    });

    it('mute turns the recognizer off; unmute turns it back on', async () => {
        const r = make();
        await started(r);
        expect(r.speech.listening).not.toBeNull();
        r.loop.toggleMute();
        expect(r.speech.listening).toBeNull();
        expect(r.speech.cancels).toBe(1);
        expect(state()).toMatchObject({ muted: true, phase: 'paused', pausedBy: 'user' });
        expect(r.announced).toEqual([en('voice.state.paused')]);
        r.loop.toggleMute();
        await settle();
        expect(r.speech.listening).not.toBeNull();
        expect(state()).toMatchObject({ muted: false, phase: 'listening' });
    });

    it('an idle Listening stays Listening: there is no silence timeout', async () => {
        const r = make();
        await started(r);
        await jest.advanceTimersByTimeAsync(30 * 60_000);
        expect(state().phase).toBe('listening');
    });

    it('the recognizer ending on its own with nothing heard just listens again', async () => {
        const r = make();
        await started(r);
        r.speech.emitFinal('');
        await settle();
        expect(r.sent).toEqual([]);
        expect(r.speech.listens).toHaveLength(2);
        expect(state().phase).toBe('listening');
    });

    it.each(['background', 'interruption', 'route'] as const)('a %s pause stays paused until a tap, which starts over', async (reason) => {
        const r = make();
        await started(r);
        await hear(r, 'hello');
        r.feed(chunk('<spoken>Hi.</spoken>'), done());
        expect(r.awake.at(-1)).toBe(true);
        r.loop.pauseFor(reason);
        expect(state()).toMatchObject({ phase: 'paused', pausedBy: reason });
        expect(r.speech.listening).toBeNull();
        expect(r.awake.at(-1)).toBe(false);
        expect(r.announced).toEqual([en('voice.state.paused')]);
        await jest.advanceTimersByTimeAsync(10 * 60_000);
        expect(state().phase).toBe('paused');

        r.loop.primaryAction();
        expect(state().phase).toBe('warming');
        await settle();
        // What was on screen stays through the new session.
        expect(state().log.some((row) => row.kind === 'user' && row.text === 'hello')).toBe(true);
        expect(state().phase).toBe('listening');
        expect(r.speech.listening).not.toBeNull();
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
        await hear(r, 'hello');
        r.feed(chunk('<spoken>Hi.</spoken>'), done());
        await settle();
        expect(r.announced).toEqual([]);
    });

    describe('the earcon haptic', () => {
        it('comes with each heard utterance in hands-free, only with the tone on', async () => {
            const on = make();
            await started(on);
            await hear(on, 'hello');
            expect(on.haptics).toBe(1);
            on.loop.close();

            const off = make({ settings: { chime: false } });
            await started(off);
            await hear(off, 'hello');
            expect(off.haptics).toBe(0);
        });
    });

    it('push to talk: listens only while held, and release ends the utterance', async () => {
        const r = make({ settings: { turn_taking: 'push_to_talk' } });
        await started(r);
        expect(r.speech.listens).toEqual([]);
        expect(state().phase).toBe('ptt_idle');
        r.loop.holdStart();
        await settle();
        expect(r.speech.listening).not.toBeNull();
        expect(state()).toMatchObject({ holding: true, phase: 'listening' });
        r.speech.emitPartial('what time is it');
        await jest.advanceTimersByTimeAsync(ENDPOINT_FLOOR_MS * 3);
        // A pause while held is not the end.
        expect(r.speech.stops).toBe(0);
        r.loop.holdEnd();
        expect(r.speech.stops).toBe(1);
        expect(state().phase).toBe('thinking');
        await settle();
        expect(r.sent).toEqual(['what time is it']);
        expect(r.haptics).toBe(2);
        // Not listening again until the next press.
        expect(r.speech.listening).toBeNull();
    });

    describe('the wake word (VOX-18)', () => {
        it('goes to standby after the follow-up window, ignores talk without the name, and wakes on it', async () => {
            const r = make({ settings: { wake_word: true } });
            await started(r);
            await jest.advanceTimersByTimeAsync(FOLLOW_UP_MS);
            expect(state().standby).toBe(true);

            await hear(r, 'what time is it');
            expect(r.sent).toEqual([]);
            expect(state().caption?.text).toBe(en('voice.sayName'));

            await hear(r, 'Hey GAIA');
            expect(state().standby).toBe(false);
            expect(spoken(r)).toEqual([line('voice.standbyOff')]);
            r.speech.finishSpeaking(true);

            await jest.advanceTimersByTimeAsync(FOLLOW_UP_MS);
            await hear(r, "hey GAIA, what's the time");
            expect(r.sent).toEqual(["what's the time"]);
        });

        it('a quiet request goes to standby and says so', async () => {
            const r = make({ settings: { wake_word: true } });
            await started(r);
            await hear(r, 'GAIA, go to sleep');
            expect(state().standby).toBe(true);
            expect(spoken(r)).toEqual([line('voice.standbyOn')]);
        });

        it('pauses after 5 minutes in standby, recognizer off, and says why; only a tap brings it back', async () => {
            const r = make({ settings: { wake_word: true } });
            await started(r);
            await jest.advanceTimersByTimeAsync(FOLLOW_UP_MS);
            await jest.advanceTimersByTimeAsync(STANDBY_PAUSE_MS);
            expect(state()).toMatchObject({ phase: 'paused', pausedBy: 'standby' });
            expect(r.speech.listening).toBeNull();
            expect(r.announced).toEqual([en('mobileApp.voice.standbyPaused')]);
            r.loop.primaryAction();
            await settle();
            expect(r.speech.listening).not.toBeNull();
            expect(state().phase).toBe('listening');
        });
    });

    describe('approvals asked aloud (VOX-13)', () => {
        async function asking(): Promise<Rig> {
            const r = make();
            await started(r);
            await hear(r, 'delete the old logs');
            r.feed({ type: 'permission_request', tool: 'run_shell_command', confirm_id: 'c1' } as unknown as StreamEvent);
            return r;
        }

        it('asks yes or no out loud, and is announced once', async () => {
            const r = await asking();
            expect(spoken(r)).toEqual([line('voice.askYesNo')]);
            expect(r.announced).toEqual([en('voice.askYesNo')]);
        });

        it('a spoken yes allows, a no denies, anything else asks again and keeps waiting', async () => {
            const r = await asking();
            await quiet(r);
            await hear(r, 'hmm, let me think');
            expect(spoken(r).at(-1)).toBe(line('voice.yesOrNo'));
            expect(r.answers).toEqual([]);
            await quiet(r);
            await hear(r, 'yes, go ahead');
            expect(r.answers).toEqual([true]);
            expect(state().log.at(-1)).toMatchObject({ kind: 'note', text: en('voice.allowed') });
            r.loop.close();

            const n = await asking();
            await hear(n, 'no');
            expect(n.answers).toEqual([false]);
            expect(state().log.at(-1)).toMatchObject({ kind: 'note', text: en('voice.denied') });
        });

        it.each([
            'I need your answer to the request on screen.',
            'the request on screen',
            "Sorry, I didn't catch your answer. The request is on screen.",
            "Sorry, I didn't catch your answer.",
            'your answer',
        ])('"%s" never allows, even once she is quiet', async (text) => {
            const r = await asking();
            await quiet(r);
            const said = spoken(r).length;
            await hear(r, text);
            expect(r.answers).toEqual([]);
            expect(spoken(r)).toHaveLength(said);
        });

        it.each(['Yes.', 'OK.'])('"%s" begun while she asks is not taken, and can be said again', async (text) => {
            const r = await asking();
            await hear(r, text);
            expect(r.answers).toEqual([]);
            expect(spoken(r)).toEqual([line('voice.askYesNo'), line('mobileApp.voice.answerAgain')]);
            expect(state().waiting).toBe(true);
            await quiet(r);
            await hear(r, text);
            expect(r.answers).toEqual([true]);
        });

        it.each(['Yes.', 'OK.'])('"%s" begun just after she stops is ignored', async (text) => {
            const r = await asking();
            r.speech.finishSpeaking();
            await jest.advanceTimersByTimeAsync(ANSWER_TAIL_MS - 100);
            await hear(r, text);
            expect(r.answers).toEqual([]);
        });

        it('an utterance that begins while she asks and ends after it is ignored', async () => {
            const r = await asking();
            r.speech.emitPartial('yes');
            r.speech.finishSpeaking();
            // Still talking: each partial holds the pause detector off until well past the tail.
            for (let ms = 0; ms <= ANSWER_TAIL_MS; ms += 100) {
                await jest.advanceTimersByTimeAsync(100);
                r.speech.emitPartial('yes');
            }
            r.speech.emitFinal('Yes.');
            await settle();
            expect(r.answers).toEqual([]);
        });

        it('a final with no partial, from a recognizer already on while she spoke, is ignored', async () => {
            const r = await asking();
            await hear(r, 'hmm');
            await quiet(r);
            r.speech.emitFinal('Yes.');
            await settle();
            expect(r.answers).toEqual([]);
            await quiet(r);
            r.speech.emitSpeechStart();
            r.speech.emitFinal('Yes.');
            await settle();
            expect(r.answers).toEqual([true]);
        });

        it('push to talk: a yes counts from the press, whatever is heard while it is held', async () => {
            const r = make({ settings: { turn_taking: 'push_to_talk' } });
            await started(r);
            const hold = async (text: string, during?: () => void) => {
                r.loop.holdStart();
                await settle();
                during?.();
                r.speech.emitPartial(text);
                r.loop.holdEnd();
                await settle();
            };
            await hold('delete the old logs');
            const ask = () => r.feed({ type: 'permission_request', tool: 'run_shell_command', confirm_id: 'c1' } as unknown as StreamEvent);
            await hold('yes', ask);
            expect(r.answers).toEqual([]);
            expect(spoken(r).at(-1)).toBe(line('mobileApp.voice.answerAgain'));
            // The press cuts GAIA off, so she never finished asking.
            expect(r.speech.isSpeaking).toBe(true);
            await hold('yes', () => expect(r.speech.isSpeaking).toBe(false));
            expect(r.answers).toEqual([]);
            await quiet(r);
            await hold('yes');
            expect(r.answers).toEqual([true]);
        });

        describe("GAIA's own voice, picked up by the microphone", () => {
            const again = line('mobileApp.voice.answerAgain');
            const status = (content: string) => ({ type: 'chunk', content }) as StreamEvent;

            it('never allows with a yes heard while GAIA is talking', async () => {
                const r = await asking();
                expect(r.speech.isSpeaking).toBe(true);
                await hear(r, 'okay');
                expect(r.answers).toEqual([]);
                expect(spoken(r).at(-1)).toBe(again);
            });

            it('nor with one whose first words come just after, and does once it is quiet', async () => {
                const r = await asking();
                r.speech.finishSpeaking(true);
                await jest.advanceTimersByTimeAsync(ECHO_TAIL_MS - 50);
                await hear(r, 'okay');
                expect(r.answers).toEqual([]);
                expect(spoken(r).at(-1)).toBe(again);
                await quiet(r);
                await hear(r, 'okay');
                expect(r.answers).toEqual([true]);
            });

            it('nor with one begun in the quiet that GAIA then talked over', async () => {
                const r = await asking();
                await quiet(r);
                r.speech.emitPartial('well');
                r.feed(status('<spoken>Okay, sure. '));
                await settle();
                expect(spoken(r).at(-1)).toBe('Okay, sure.');
                r.speech.emitFinal('well okay sure');
                await settle();
                expect(r.answers).toEqual([]);
            });

            it('its own lines, coming back as speech, neither allow nor set it talking to itself', async () => {
                for (const key of ['voice.askYesNo', 'voice.yesOrNo', 'voice.needsYou', 'mobileApp.voice.answerAgain', 'mobileApp.voice.answerOnScreen', 'mobileApp.voice.tooLong', 'mobileApp.voice.notYet'] as const) {
                    const r = await asking();
                    const said = spoken(r).length;
                    await hear(r, line(key));
                    expect(r.answers).toEqual([]);
                    expect(spoken(r)).toHaveLength(said);
                    r.loop.close();
                }
            });
        });

        it.each(['begun while it plays', 'it starts during', 'begun just after it'])('a yes is not taken over any other sound the app makes: %s', async (when) => {
            const r = await asking();
            await quiet(r);
            let stop = when === 'it starts during' ? null : soundOn();
            if (when === 'begun just after it') stop!();
            r.speech.emitPartial('yes');
            stop ??= soundOn();
            stop();
            r.speech.emitFinal('yes');
            await settle();
            expect(r.answers).toEqual([]);
            expect(spoken(r).at(-1)).toBe(line('mobileApp.voice.answerAgain'));
            await quiet(r);
            await hear(r, 'yes');
            expect(r.answers).toEqual([true]);
        });

        it("a yes with no words before its final counts from the recognizer's own start of speech", async () => {
            const r = await asking();
            await quiet(r);
            r.speech.emitSpeechStart();
            r.speech.emitFinal('yes');
            await settle();
            expect(r.answers).toEqual([true]);
        });

        it.each(['I need your answer', 'on screen', 'catch your answer'])('"%s" is ignored while she is still asking', async (text) => {
            const r = await asking();
            await hear(r, text);
            expect(r.answers).toEqual([]);
        });

        it('"Yes, OK" after her question allows', async () => {
            const r = await asking();
            await quiet(r);
            await hear(r, 'Yes, OK.');
            expect(r.answers).toEqual([true]);
        });

        it('"no" denies while she is still asking', async () => {
            const r = await asking();
            await hear(r, 'no');
            expect(r.answers).toEqual([false]);
        });

        describe('a yes needs the right card and the end of the question, both', () => {
            const ask = async () => {
                const r = await asking();
                let card: string | null = 'c1\u0000ls';
                r.deps.host.allowable = () => card;
                return { r, show: (next: string | null) => (card = next) };
            };

            it.each([['changed', 'c1\u0000ls -la'], ['was replaced', 'c2\u0000ls'], ['closed', null]])('begun after the question, but the card %s: refused', async (_, next) => {
                const { r, show } = await ask();
                await quiet(r);
                r.speech.emitPartial('yes');
                show(next);
                r.speech.emitFinal('yes');
                await settle();
                expect(r.answers).toEqual([]);
            });

            it('begun and ended on another card than the one asked about: refused', async () => {
                const { r, show } = await ask();
                show('c2\u0000ls');
                await quiet(r);
                await hear(r, 'yes');
                expect(r.answers).toEqual([]);
            });

            it('on the right card, but before the question was over for long enough: refused', async () => {
                const { r } = await ask();
                r.speech.finishSpeaking(true);
                await jest.advanceTimersByTimeAsync(ECHO_TAIL_MS + 100);
                await hear(r, 'yes');
                expect(r.answers).toEqual([]);
                expect(spoken(r).at(-1)).toBe(line('mobileApp.voice.answerAgain'));
            });

            it('begun a moment after another sound the app made: refused', async () => {
                const { r } = await ask();
                await quiet(r);
                soundOn()();
                await jest.advanceTimersByTimeAsync(ECHO_TAIL_MS - 100);
                await hear(r, 'yes');
                expect(r.answers).toEqual([]);
            });

            it('both right: allowed once, and a second yes does nothing', async () => {
                const { r } = await ask();
                await quiet(r);
                await hear(r, 'yes');
                await hear(r, 'yes');
                expect(r.answers).toEqual([true]);
                expect(r.stops).toBe(0);
            });
        });

        it('with a screen reader running, hands-free takes a no but no yes, and push to talk takes both', async () => {
            const r = await asking();
            r.screenReader = true;
            await quiet(r);
            await hear(r, 'yes');
            expect(r.answers).toEqual([]);
            expect(spoken(r).at(-1)).toBe(line('mobileApp.voice.answerOnScreen'));
            await quiet(r);
            await hear(r, 'no');
            expect(r.answers).toEqual([false]);
            r.loop.close();

            const p = make({ settings: { turn_taking: 'push_to_talk' } });
            p.screenReader = true;
            await started(p);
            const hold = async (text: string) => {
                p.loop.holdStart();
                await settle();
                p.speech.emitPartial(text);
                p.loop.holdEnd();
                await settle();
            };
            await hold('delete the old logs');
            p.feed({ type: 'permission_request', tool: 'run_shell_command', confirm_id: 'c1' } as unknown as StreamEvent);
            await settle();
            await quiet(p);
            await hold('yes');
            expect(p.answers).toEqual([true]);
        });

        it('a no over its voice is still taken, so GAIA can be interrupted', async () => {
            const r = await asking();
            expect(r.speech.isSpeaking).toBe(true);
            await hear(r, 'no');
            expect(r.answers).toEqual([false]);
        });

        it('a yes whose start was never heard is not taken, and GAIA says why', async () => {
            const r = await asking();
            await quiet(r);
            r.speech.emitFinal('yes');
            await settle();
            expect(r.answers).toEqual([]);
            expect(spoken(r).at(-1)).toBe(line('mobileApp.voice.answerAgain'));
        });

        describe('words shown, and then a final with none', () => {
            /** The recognizer shows each of `partials` in turn, then ends with nothing. */
            const unfinished = async (r: Rig, ...partials: string[]) => {
                for (const text of partials) r.speech.emitPartial(text);
                r.speech.emitFinal('');
                await settle();
            };
            const quietAsk = async () => {
                const r = await asking();
                await quiet(r);
                return r;
            };

            it.each(['no', 'No.', 'nope', 'no, no', 'no, stop', "no, don't", 'never mind', 'do not', 'cancel'])('"%s" is taken as the no it is', async (text) => {
                const r = await quietAsk();
                await unfinished(r, text);
                expect(r.answers).toEqual([false]);
                expect(state().heard).toBe(text);
                expect(state().log.slice(-2)).toMatchObject([{ kind: 'user', text }, { kind: 'note', text: en('voice.denied') }]);
            });

            it.each(['no wait, yes', 'no wait', 'wait no', 'no problem', 'no, go ahead', "don't stop", "don't worry", 'no one', 'yes', 'okay', 'yes or no', 'allow', 'hmm', ''])('"%s" decides nothing, and GAIA keeps waiting', async (text) => {
                const r = await quietAsk();
                const said = spoken(r).length;
                await unfinished(r, text);
                expect(r.answers).toEqual([]);
                expect(spoken(r)).toHaveLength(said);
                expect(state().waiting).toBe(true);
                expect(r.speech.listening).not.toBeNull();
                await hear(r, 'yes');
                expect(r.answers).toEqual([true]);
            });

            it('reads either apostrophe', async () => {
                const r = await quietAsk();
                await unfinished(r, 'don\u2019t stop');
                expect(r.answers).toEqual([]);
                await unfinished(r, 'don\u2019t');
                expect(r.answers).toEqual([false]);
            });

            it('only the last words shown count', async () => {
                const r = await quietAsk();
                await unfinished(r, 'no', 'no wait', 'no wait yes');
                expect(r.answers).toEqual([]);
                await unfinished(r, 'no', '');
                expect(r.answers).toEqual([]);
            });

            it('words of an earlier utterance count for nothing', async () => {
                const r = await quietAsk();
                r.speech.emitPartial('no');
                r.loop.toggleMute();
                r.loop.toggleMute();
                await settle();
                r.speech.emitSpeechStart();
                await unfinished(r);
                expect(r.answers).toEqual([]);
            });

            it('words begun before the request opened count for nothing', async () => {
                const r = make();
                r.speech.speech['en-US'] = { ok: false, reason: 'no_offline_voice', language: 'en-US' };
                await started(r);
                await hear(r, 'delete the old logs');
                r.speech.emitPartial('no');
                r.feed({ type: 'permission_request', tool: 'run_shell_command', confirm_id: 'c1' } as unknown as StreamEvent);
                await unfinished(r, 'no');
                expect(r.answers).toEqual([]);
            });

            it('words begun on one request count for nothing on the next', async () => {
                const r = make();
                r.speech.speech['en-US'] = { ok: false, reason: 'no_offline_voice', language: 'en-US' };
                await started(r);
                await hear(r, 'delete the old logs');
                r.feed({ type: 'permission_request', tool: 'run_shell_command', confirm_id: 'c1' } as unknown as StreamEvent);
                r.speech.emitPartial('no');
                r.feed({ type: 'permission_request', tool: 'run_shell_command', confirm_id: 'c2' } as unknown as StreamEvent);
                await unfinished(r, 'no');
                expect(r.answers).toEqual([]);
                await unfinished(r, 'no');
                expect(r.answers).toEqual([false]);
            });

            it.each(['while GAIA talks', 'just after she stops', 'as another sound plays', 'with a screen reader running'])('"no" heard %s may not be the person, and decides nothing', async (when) => {
                const r = when === 'while GAIA talks' || when === 'just after she stops' ? await asking() : await quietAsk();
                if (when === 'just after she stops') {
                    r.speech.finishSpeaking(true);
                    await jest.advanceTimersByTimeAsync(ANSWER_TAIL_MS - 100);
                }
                if (when === 'with a screen reader running') r.screenReader = true;
                r.speech.emitPartial('no');
                if (when === 'as another sound plays') soundOn()();
                r.speech.emitFinal('');
                await settle();
                expect(r.answers).toEqual([]);
            });

            it('a no for a request already answered on screen adds nothing', async () => {
                const r = await quietAsk();
                r.request(false);
                await unfinished(r, 'no');
                expect(r.answers).toEqual([]);
                expect(state().log.at(-1)).toMatchObject({ kind: 'note', text: en('voice.askYesNo') });
            });

            it('with no request open, nothing is sent or stopped', async () => {
                const r = make();
                await started(r);
                await unfinished(r, 'no');
                expect(r.sent).toEqual([]);
                expect(state().phase).toBe('listening');
                await hear(r, 'find invoices');
                await unfinished(r, 'no');
                expect(r.stops).toBe(0);
                expect(r.answers).toEqual([]);
                expect(state().log.filter((row) => row.kind === 'user')).toHaveLength(1);
            });

            it('push to talk: a no held after the question counts, a yes never does', async () => {
                const r = make({ settings: { turn_taking: 'push_to_talk' } });
                await started(r);
                const hold = async (text: string, final: string | null) => {
                    r.loop.holdStart();
                    await settle();
                    r.speech.emitPartial(text);
                    r.speech.finalText = final;
                    r.loop.holdEnd();
                    await settle();
                };
                await hold('delete the old logs', null);
                r.feed({ type: 'permission_request', tool: 'run_shell_command', confirm_id: 'c1' } as unknown as StreamEvent);
                await settle();
                await quiet(r);
                await hold('yes', '');
                expect(r.answers).toEqual([]);
                await hold('no', '');
                expect(r.answers).toEqual([false]);
            });
        });

        it('a question card is answered on screen, with voice.needsYou', async () => {
            const r = make();
            await started(r);
            await hear(r, 'book a table');
            r.feed({ type: 'needs_input', request_id: 'q1' } as unknown as StreamEvent);
            expect(spoken(r)).toEqual([line('voice.needsYou')]);
        });
    });

    describe('a request voice mode never asked about', () => {
        /** One that already waited as voice mode opened, over a turn it didn't send. */
        const openedOnto = async () => {
            const over = { busy: true };
            const r = make(over);
            r.request(true);
            await started(r);
            return { r, over };
        };
        /** One that came back with a turn voice mode sent. */
        const cameBack = async () => {
            const r = make();
            await started(r);
            await hear(r, 'delete the old logs');
            r.request(true);
            return r;
        };

        it.each(['yes', 'and add a summary', 'no'])('that waited as it opened is left to the screen, and "%s" is not sent later', async (words) => {
            const { r, over } = await openedOnto();
            await hear(r, words);
            expect(spoken(r)).toEqual([line('voice.needsYou')]);
            expect(r.answers).toEqual([]);
            r.request(false);
            over.busy = false;
            r.loop.chatIdle();
            expect(r.sent).toEqual([]);
            await quiet(r);
            await hear(r, 'and now a summary');
            expect(r.sent).toEqual(['and now a summary']);
        });

        it.each(['yes', 'and add a summary'])('that came back is left to the screen, and "%s" is not sent after the turn', async (words) => {
            const r = await cameBack();
            await hear(r, words);
            expect(spoken(r)).toEqual([line('voice.needsYou')]);
            expect(r.answers).toEqual([]);
            r.feed(chunk('<spoken>Done.</spoken>'), done());
            expect(r.sent).toEqual(['delete the old logs']);
        });

        it('leaves a stop word to stop the turn', async () => {
            const r = await cameBack();
            await hear(r, 'stop');
            expect(r.stops).toBe(1);
            expect(r.answers).toEqual([]);
        });

        it('never answers its own voice', async () => {
            const r = await cameBack();
            await hear(r, 'yes');
            await hear(r, line('voice.needsYou'));
            await hear(r, 'some other words');
            expect(spoken(r)).toEqual([line('voice.needsYou')]);
        });

        it('shows, without a word, that words said over its voice went nowhere', async () => {
            const r = await cameBack();
            r.feed(chunk('<spoken>Looking at the logs now. </spoken>'));
            await settle();
            const before = spoken(r);
            expect(before).toHaveLength(1);
            await hear(r, 'some other words');
            expect(spoken(r)).toEqual(before);
            expect(state().caption).toEqual({ kind: 'status', text: en('voice.needsYou'), lit: Infinity });
        });

        it.each(['stop', 'stop, and add a summary', 'no, wait', 'cancel that'])('"%s" stops a turn that ran as it opened, and sends nothing', async (words) => {
            const { r, over } = await openedOnto();
            await hear(r, words);
            expect(r.stops).toBe(1);
            expect(spoken(r)).toEqual([]);
            expect(r.answers).toEqual([]);
            r.request(false);
            over.busy = false;
            r.loop.turnEnded(true);
            r.loop.chatIdle();
            expect(r.sent).toEqual([]);
            expect(stopNotes()).toHaveLength(1);
            expect(state().caption?.text).toBe(en('voice.stopped'));
            r.loop.turnEnded(true);
            expect(stopNotes()).toHaveLength(1);
        });

        it.each(['no', 'no thanks', 'no, add a summary'])('"%s" may be meant for the request, so it stops nothing', async (words) => {
            const { r } = await openedOnto();
            await hear(r, words);
            expect(r.stops).toBe(0);
            expect(spoken(r)).toEqual([line('voice.needsYou')]);
        });

        it('sends nothing said after a stop word of its own turn either', async () => {
            const r = await cameBack();
            await hear(r, 'stop, and add a summary');
            expect(r.stops).toBe(1);
            r.feed(done({ cancelled: true } as Partial<StreamEvent>));
            expect(r.sent).toEqual(['delete the old logs']);
            expect(stopNotes()).toHaveLength(1);
        });
    });

    describe('a stop word over a turn voice mode did not start', () => {
        it('stops it, and what follows goes once it has ended', async () => {
            const over = { busy: true };
            const r = make(over);
            await started(r);
            await hear(r, 'stop, make it a cat');
            expect(r.stops).toBe(1);
            expect(r.sent).toEqual([]);
            over.busy = false;
            r.loop.turnEnded(true);
            r.loop.chatIdle();
            expect(r.sent).toEqual(['make it a cat']);
            expect(stopNotes()).toEqual([]);
        });

        it('is not taken for one while its own turn is being put away', async () => {
            const over = { busy: false };
            const r = make(over);
            await started(r);
            await hear(r, 'draw a dog');
            over.busy = true;
            r.feed(chunk('<spoken>Done.</spoken>'), done());
            await quiet(r);
            await hear(r, 'no, make it a cat');
            expect(r.stops).toBe(0);
            over.busy = false;
            r.loop.turnEnded(false);
            r.loop.chatIdle();
            expect(r.sent).toEqual(['draw a dog', 'no, make it a cat']);
        });
    });

    describe('a request whose answer is on its way', () => {

        it('says nothing of one whose spoken answer is on its way', async () => {
            const r = make();
            r.deps.host.answerPermission = (allow) => {
                r.answers.push(allow);
                return true;
            };
            await started(r);
            await hear(r, 'delete the old logs');
            r.feed({ type: 'permission_request', tool: 'run_shell_command', confirm_id: 'c1' } as unknown as StreamEvent);
            await settle();
            await hear(r, 'no');
            expect(r.answers).toEqual([false]);
            await quiet(r);
            await hear(r, 'write a summary instead');
            expect(spoken(r)).toEqual([line('voice.askYesNo')]);
            r.feed(chunk('<spoken>Done.</spoken>'), done());
            expect(r.sent).toEqual(['delete the old logs', 'write a summary instead']);
        });
    });

    describe('talking while GAIA works (VOX-21)', () => {
        it('drops backchannels, queues other talk, and a stop word stops the turn and sends what follows', async () => {
            const r = make();
            await started(r);
            await hear(r, 'draw a dog');
            await hear(r, 'mhm');
            expect(state().log.filter((row) => row.kind === 'user')).toHaveLength(1);

            await hear(r, 'no, wait, make it a cat');
            expect(r.stops).toBe(1);
            r.feed(done({ cancelled: true } as Partial<StreamEvent>));
            expect(state().log.some((row) => row.kind === 'note' && row.text === en('voice.stopped'))).toBe(false);
            expect(r.sent).toEqual(['draw a dog', 'make it a cat']);

            await hear(r, 'and make it orange');
            expect(r.sent).toHaveLength(2);
            r.feed(chunk('<spoken>Done.</spoken>'), done());
            expect(r.sent).toEqual(['draw a dog', 'make it a cat', 'and make it orange']);
        });

        // What the server's SSE handler sends for `rm old-leaf-list.txt`, in order.
        const command = { command: 'rm old-leaf-list.txt' };
        const asked = [
            { type: 'tool_start', tool: 'run_shell_command', detail: 'Executing a shell command', narration: 'Running a shell command' },
            { type: 'tool_args', tool: 'run_shell_command', args: command, detail: 'command: rm old-leaf-list.txt', narration: 'Deleting old-leaf-list.txt' },
            { type: 'permission_request', tool: 'run_shell_command', args: command, confirm_id: 'c1' },
        ] as unknown as StreamEvent[];
        const answered = (approved: boolean) => [
            { type: 'permission_resolved', confirm_id: 'c1', approved },
            approved
                ? { type: 'tool_result', tool: 'run_shell_command', title: 'Result', summary: 'Command completed (no output)', success: true, status: 'success' }
                : { type: 'tool_result', tool: 'run_shell_command', title: 'Result', summary: 'denied: declined by the user', success: false, status: 'denied' },
            { type: 'tool_end', success: approved },
        ] as unknown as StreamEvent[];
        const toolRow = () => state().log.find((l) => l.kind === 'tool')!;

        it('shows a command as waiting for your OK, then words it as it ended', async () => {
            const r = make();
            await started(r);
            await hear(r, 'delete the list');
            r.feed(...asked);
            expect(state().waiting).toBe(true);
            expect(toolRow()).toMatchObject({ done: false, label: 'Deleting old-leaf-list.txt' });
            const [allowed, ...ran] = answered(true);
            r.feed(allowed!);
            expect(state().waiting).toBe(false);
            expect(toolRow()).toMatchObject({ done: false, label: 'Deleting old-leaf-list.txt' });
            r.feed(...ran);
            expect(toolRow()).toMatchObject({ done: true, ok: true, label: 'Deleted old-leaf-list.txt' });
        });

        it('never words a denied command as one that ran', async () => {
            const r = make();
            await started(r);
            await hear(r, 'delete the list');
            r.feed(...asked, ...answered(false));
            expect(toolRow()).toMatchObject({ ok: false, label: 'You declined: Deleting old-leaf-list.txt' });
        });

        it('a turn that fails says so', async () => {
            const r = make();
            await started(r);
            await hear(r, 'hello');
            r.feed({ type: 'error', content: 'boom' } as StreamEvent);
            expect(state().log.at(-1)).toMatchObject({ kind: 'note', text: en('chatError.unknown') });
            expect(state().turnRunning).toBe(false);
        });

        it('shows why a turn was refused, and never says it is done', async () => {
            const r = make();
            await started(r);
            await hear(r, 'hello');
            const reason = 'Voice mode needs a newer GAIA agent. Update GAIA to the latest version, then try again.';
            r.feed({ type: 'agent_error', content: reason } as StreamEvent, done({ message_id: 1, content: '', failed: true }));
            expect(state().log.at(-1)).toMatchObject({ kind: 'note', text: reason });
            expect(state().caption).toEqual({ kind: 'status', text: reason, lit: Infinity });
            expect(spoken(r)).toEqual([]);
        });

        it('keeps the generic line for a failed turn that gives no reason', async () => {
            const r = make();
            await started(r);
            await hear(r, 'hello');
            r.feed(done({ message_id: 1, content: '', failed: true }));
            expect(state().caption).toMatchObject({ text: en('voice.turnFailed') });
        });

        it('talk while a typed turn runs waits for it', async () => {
            const r = make({ busy: true });
            await started(r);
            await hear(r, 'and add a summary');
            expect(state().turnRunning).toBe(false);
            expect(r.sent).toEqual([]);
        });
    });

    it('re-reads the settings after a tool result and applies them live (VOX-20)', async () => {
        const r = make();
        await started(r);
        r.deps.readSettings = jest.fn(async () => ({ ...SETTINGS, chime: false, wake_word: true, captions: false }) as VoiceSettings);
        await hear(r, 'no more chime');
        r.feed(
            { type: 'tool_start', tool: 'set_voice_setting', tool_args: { name: 'chime', value: false } } as unknown as StreamEvent,
            { type: 'tool_result', summary: 'Chime is off.', success: true } as unknown as StreamEvent,
        );
        await settle();
        expect(r.deps.readSettings).toHaveBeenCalled();
        expect(state().status).toMatchObject({ chime: false, wake_word: true, captions: false });
        expect(state().captions).toBe(false);
    });

    it('a settings reply missing a field shows the settings_invalid card with the field names', async () => {
        const invalid = new GaiaError('mobileApp.yourPc.voice.error.settings_invalid.body', { fields: 'chime' }, { cause: new VoiceReplyInvalidError('settings', ['chime']) });
        const r = make({ deps: { readSettings: jest.fn(async () => Promise.reject(invalid)) } });
        r.loop.start();
        await settle();
        expect(state().error).toEqual({ code: 'settings_invalid', detail: 'chime' });
        expect(r.speech.listens).toHaveLength(0);
    });

    it('a language with no offline voice is captioned instead of spoken (VOX-17)', async () => {
        const speech = new FakeSpeech();
        speech.speech['ar-SA'] = { ok: false, reason: 'no_offline_voice', language: 'ar-SA' };
        speech.recognition['ar-SA'] = { ok: true };
        const r = make({ speech, deps: { tag: 'ar-SA', voice: () => ({ voiceId: null, rate: 1 }) } });
        await started(r);
        expect(r.speech.listens[0]?.tag).toBe('ar-SA');
        expect(state().status).toMatchObject({ language: 'ar-SA', speaks: false });
        expect(state().captions).toBe(true);
        r.loop.setCaptions(false);
        expect(state().captions).toBe(true);
        await hear(r, 'مرحبا');
        r.feed(chunk('<spoken>Hi.</spoken>'), done());
        expect(spoken(r)).toEqual([]);
        expect(state().caption).toMatchObject({ text: 'Hi.', lit: Infinity });
    });

    it('on the offline engine it runs on the default settings and never reads the PC', async () => {
        const r = make({ deps: { readSettings: null, saveSettings: null, offline: true } });
        await started(r);
        expect(state()).toMatchObject({ offline: true, status: { ...OFFLINE_VOICE_SETTINGS, language: 'en-US', speaks: true } });
        r.loop.setChime(false);
        expect(state().status?.chime).toBe(false);
    });

    it("the recognizer refusing says why on the phone's own screen, and a failure shows the retry card", async () => {
        const refused = make();
        refused.speech.listenRefusal = { reason: 'no_permission', which: 'microphone' };
        await started(refused);
        expect(state().error).toEqual({ code: 'speech_unavailable', unavailable: { reason: 'no_permission', which: 'microphone' } });
        expect(refused.announced).toEqual([]);
        refused.loop.close();

        const r = make();
        await started(r);
        r.speech.emitListenError({ reason: 'failed', detail: 'audio engine stopped' });
        expect(state()).toMatchObject({ error: { code: 'asr_failed', detail: 'audio engine stopped' }, phase: 'paused' });
        expect(r.announced).toEqual([en('voice.error.asr_failed')]);
        r.loop.retry();
        await settle();
        expect(state().error).toBeNull();
        expect(r.speech.listening).not.toBeNull();
    });

    it('a reply the phone cannot speak notes it and keeps the session going', async () => {
        const r = make({ deps: { voice: () => ({ voiceId: 'gone.voice', rate: 1 }) } });
        await started(r);
        await hear(r, 'hello');
        r.feed(chunk('<spoken>Hi there.</spoken>'), done());
        await settle();
        expect(state().error).toBeNull();
        expect(state().phase).toBe('listening');
        expect(state().log.some((row) => row.kind === 'note' && row.text === en('voice.error.tts_failed'))).toBe(true);
    });

    it('notes a failed voice once per reply, however many chunks fail', async () => {
        const r = make({ deps: { voice: () => ({ voiceId: 'gone.voice', rate: 1 }) } });
        await started(r);
        const notes = () => state().log.filter((row) => row.kind === 'note' && row.text === en('voice.error.tts_failed')).length;
        await hear(r, 'hello');
        r.feed(chunk('<spoken>One. Two. Three.</spoken>'), done());
        await settle();
        expect(r.speech.spoken).toHaveLength(0);
        expect(notes()).toBe(1);
        await hear(r, 'again');
        r.feed(chunk('<spoken>Four. Five.</spoken>'), done());
        await settle();
        expect(notes()).toBe(2);
    });

    it('closing gives the mic and the voice back', async () => {
        const r = make();
        await started(r);
        await hear(r, 'tell me a story');
        r.feed(chunk('<spoken>Once upon a time. '));
        await settle();
        r.loop.close();
        expect(r.speech.listening).toBeNull();
        expect(r.speech.isSpeaking).toBe(false);
        expect(r.speech.listenerCount('partial')).toBe(0);
        expect(state().open).toBe(false);
    });
});

describe('a question on screen over voice mode', () => {
    it('stops listening while it is held, and listens again after', async () => {
        const r = make();
        await started(r);
        const before = r.speech.listens.length;
        r.loop.hold(true);
        await settle();
        r.speech.emitPartial('yes');
        r.speech.emitFinal('yes');
        await settle();
        expect(r.sent).toEqual([]);
        expect(r.speech.listens).toHaveLength(before);
        r.loop.hold(false);
        await settle();
        expect(r.speech.listens).toHaveLength(before + 1);
    });

    it('a turn that failed for a reason of its own says that reason', async () => {
        const r = make();
        r.deps.host.failedAs = () => 'mobileApp.cloudConsent.voiceNotSent';
        await started(r);
        await hear(r, 'Read my notes');
        r.taps.at(-1)!.error();
        await settle();
        expect(state().log.at(-1)).toMatchObject({ kind: 'note', text: line('mobileApp.cloudConsent.voiceNotSent') });
        expect(r.announced).toContain(line('mobileApp.cloudConsent.voiceNotSent'));
    });
});

describe('an answer written beside a last call', () => {
    const TEXT = '<spoken>Your list is ready.</spoken>\n\nIt has **three** items.';
    const answer = { type: 'answer', content: TEXT } as StreamEvent;
    const last = done({ content: TEXT, message_id: 1 });

    it.each([[true], [false]])('is said, captioned and listed once (status updates %s)', async (status_updates) => {
        const r = make({ settings: { status_updates } });
        await started(r);
        await hear(r, 'make a list');
        r.feed(chunk(TEXT), { type: 'commentary', content: TEXT } as StreamEvent, { type: 'plan', steps: [] } as unknown as StreamEvent, answer, last);
        await settle();
        expect(spoken(r)).toEqual(['Your list is ready.']);
        expect(state().caption).toMatchObject({ kind: 'spoken', text: 'Your list is ready.' });
        expect(state().log.some((row) => row.kind === 'status' || row.text.includes('<spoken>'))).toBe(false);
    });
});
