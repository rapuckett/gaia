// Copyright(C) 2026 Advanced Micro Devices, Inc. All rights reserved.
// SPDX-License-Identifier: MIT

/**
 * Voice mode's turn loop on the phone, all on the phone's own speech: its recognizer hears the user, each utterance goes
 * out as an ordinary chat turn with `reply_style: "voice"`, and the reply's spoken block is read by its own voice, a
 * sentence at a time as it streams. Talking over GAIA stops the voice. No audio leaves the phone. Writes what the screen
 * shows into `useVoiceStore`.
 */

import { Platform } from 'react-native';

import type { MessageKey } from '@webui/i18n/registry';
import { afterName, afterStopWord, asksForQuiet, FOLLOW_UP_MS, imageIn, isBackchannel, spokenApproval, yesOrNo } from '@webui/voice/conversationRules.core';
import { failureLine, VoiceTurnTap, type StepBuilder, type TurnOutcome } from '@webui/voice/turnTap.core';
import { classifyChatError } from '@webui/utils/streamErrors.core';
import { toolRowText } from '@webui/utils/agentActivity.core';
import { toolResultUpdates } from '@webui/utils/toolEvents.core';
import { VoiceReplyInvalidError } from '@webui/utils/voiceReply.core';

import type { StreamEvent, VoiceSettings, VoiceSettingsUpdate } from '@/api/client.types';
import { GaiaNetworkError } from '@/api/errors';
import { soundSince } from '@/features/audio/appSound';
import type { Translate } from '@/i18n/useT';
import { useVoiceStore, type PhoneVoiceFailure, type PhoneVoiceStatus, type VoiceLogRow, type VoicePausedBy, type VoicePhase } from '@/state/voice';

import { isSpeechUnavailable, type GaiaSpeech, type SpeechListenError } from './speechTypes';
import { voiceErrorText } from './voiceErrors';

/** In standby this long without hearing "Hey GAIA", voice mode pauses like Pause does. */
export const STANDBY_PAUSE_MS = 5 * 60_000;

/** How long after GAIA's voice stops a yes may begin: the speaker's buffer, then the recognizer's lag to its first partial. */
export const ANSWER_TAIL_MS = 1000;

/** The shortest pause that ends an utterance: a phone's recognizer sends partials less often than the PC's. */
export const ENDPOINT_FLOOR_MS = 1000;

/** How long after the last partial a pause counts as the end of speech, for a `silence_ms` setting. */
export const endpointDelay = (silenceMs: number | undefined): number => Math.max(silenceMs ?? 0, ENDPOINT_FLOOR_MS);

/**
 * How long after GAIA stops talking its own voice may still be arriving as recognized words: the sound's way out of the
 * speaker, then the recognizer's time to report it. An estimate, kept short because people answer quickly.
 */
export const ECHO_TAIL_MS = 500;

/** Voice mode's settings where there is no PC to keep them (the offline engine): the PC's own defaults. */
export const OFFLINE_VOICE_SETTINGS: Required<Pick<VoiceSettings, 'captions' | 'chime' | 'wake_word' | 'status_updates' | 'turn_taking' | 'silence_ms'>> = {
    captions: true,
    chime: true,
    wake_word: true,
    status_updates: true,
    turn_taking: 'hands_free',
    silence_ms: 500,
};

/** Words that hint at an interruption rather than the room: one word could be GAIA's own voice heard by the mic. */
const BARGE_IN_WORDS = 2;

export interface VoiceHost {
    /** Send `text` as this chat's next message, spoken style. False when the chat can't take it now. */
    sendTurn(text: string, tap: VoiceTurnTap): boolean;
    /** Why the last turn failed, when it has a line of its own; null for the general one. */
    failedAs?(): MessageKey | null;
    /** The chat has a turn running, whoever sent it. */
    running(): boolean;
    /** Stop the running turn, as the Stop button does. */
    stopTurn(): void;
    /** Answer this chat's open permission prompt; false when there is none. `settled` is told once the PC took the answer (null), or why not and whether the prompt still waits. */
    answerPermission(allow: boolean, settled: (refusal: { line: MessageKey; open: boolean } | null) => void): boolean;
    /** The open prompt while its card is in view with Allow live, named by its id and content; null otherwise. */
    allowable(): string | null;
    /** A screen reader is running: hands-free, its voice reading the card could pass for a yes. */
    screenReader(): boolean;
    /** What to say when a spoken yes can't be taken for the open prompt; false when there is none. */
    notAllowed(): MessageKey | false;
}

export interface VoiceLoopDeps {
    /** The phone's own recognizer and voice. */
    speech: GaiaSpeech;
    host: VoiceHost;
    /** The chat voice mode belongs to. */
    chatId: string;
    /** The language to listen and speak in; the caller has checked the phone can recognize it. */
    tag: string;
    /** The voice chosen in Settings › Voice (null for the phone's default for `tag`) and the speed, 1 being normal; read at each sentence, so a change applies to the next one. */
    voice(): { voiceId: string | null; rate: number };
    /** The paired PC's voice-mode settings; null on the offline engine, which runs on OFFLINE_VOICE_SETTINGS. */
    readSettings: (() => Promise<VoiceSettings>) | null;
    saveSettings: ((change: VoiceSettingsUpdate) => Promise<VoiceSettings>) | null;
    /** Voice mode talks to the offline engine on this phone. */
    offline?: boolean;
    t: Translate;
    buildStep: StepBuilder;
    keepAwake(on: boolean): void;
    /** The light tap that goes with the earcon, and with a push-to-talk press and release. */
    haptic(): void;
    /** Read out once to a screen reader: only pauses, errors and approval cards. */
    announce(text: string): void;
    newId?(): string;
    /** How long standby lasts before it pauses; STANDBY_PAUSE_MS unless a gallery scene shortens it. */
    standbyPauseMs?: number;
}

/** Feeds a chat stream event to the voice tap the way the desktop's stream callbacks do. */
export function feedTap(tap: VoiceTurnTap, event: StreamEvent, t: Translate): void {
    if (event.type === 'chunk' || event.type === 'answer') tap.chunk(event);
    else if (event.type === 'done') tap.done(event);
    else if (event.type === 'error') tap.error(classifyChatError(new Error(event.content || 'Unknown error'), t).text);
    else tap.agentEvent(event);
}

const messageOf = (err: unknown): string => (err instanceof Error ? err.message : String(err));

/** An unusable settings reply, however the data layer wrapped it. */
function invalidReply(err: unknown): VoiceReplyInvalidError | null {
    if (err instanceof VoiceReplyInvalidError) return err;
    const cause = (err as { cause?: unknown } | null)?.cause;
    return cause instanceof VoiceReplyInvalidError ? cause : null;
}

/** A field the strict reply check already required, though the generated type calls it optional. */
function present<T>(value: T | null | undefined, field: string): T {
    if (value === undefined || value === null) throw new VoiceReplyInvalidError('settings', [field]);
    return value;
}

function statusOf(saved: VoiceSettings, language: string, speaks: boolean): PhoneVoiceStatus {
    return {
        language,
        speaks,
        captions: present(saved.captions, 'captions'),
        chime: present(saved.chime, 'chime'),
        wake_word: present(saved.wake_word, 'wake_word'),
        status_updates: present(saved.status_updates, 'status_updates'),
        turn_taking: present(saved.turn_taking, 'turn_taking'),
        silence_ms: present(saved.silence_ms, 'silence_ms'),
    };
}

/** Whole sentences at the front of `text`, and what is left after them. */
export function splitSentences(text: string): { sentences: string[]; rest: string } {
    const sentences: string[] = [];
    const end = /[.!?。！？؟…]+["'”’)\]]*\s+/g;
    let from = 0;
    for (let m = end.exec(text); m; m = end.exec(text)) {
        const sentence = text.slice(from, m.index + m[0].length).trim();
        if (sentence) sentences.push(sentence);
        from = m.index + m[0].length;
    }
    return { sentences, rest: text.slice(from) };
}

const words = (text: string) => text.split(/\s+/).filter(Boolean).length;
const collapse = (text: string) => text.replace(/\s+/g, ' ').trim();

const isNo = (text: string) => yesOrNo(text) === false;

/**
 * Whether the whole of `text` is a refusal: "no", "never mind", "no, don't", and nothing beside it. `yesOrNo` alone
 * finds a no inside a longer sentence, which is not enough for words the recognizer never finished.
 */
export function onlyRefuses(text: string): boolean {
    const said = text.replace(/\u2019/g, "'").split(/[^\p{L}\p{N}']+/u).filter(Boolean);
    let at = 0;
    while (at < said.length) {
        const word = said[at]!;
        const next = said[at + 1];
        // A pair counts only when it takes both words to say no, so "wait no" isn't one.
        const size = isNo(word) ? 1 : next && !isNo(next) && isNo(`${word} ${next}`) ? 2 : 0;
        if (!size) return false;
        const no = said.slice(at, at + size).join(' ');
        at += size;
        // Only a stop word may have another no after it: "don't stop" says to go on.
        if (at < said.length && afterStopWord(no) !== '') return false;
    }
    return said.length > 0;
}

let sessionCount = 0;

export type VoiceLoop = ReturnType<typeof createVoiceLoop>;

export function createVoiceLoop(deps: VoiceLoopDeps) {
    const { speech, host, t } = deps;
    const set = useVoiceStore.setState;
    const get = useVoiceStore.getState;
    const newId = deps.newId ?? (() => `voice-${Date.now()}-${++sessionCount}`);

    let alive = false;
    /** Set once a session's settings are read: from then the loop listens and speaks until it pauses or fails. */
    let running = false;
    /** The session being started or running; anything resolving for another is stale. */
    let current: string | null = null;
    let status: PhoneVoiceStatus | null = null;
    let userPaused = false;
    let pending: string[] = [];
    let replacing = false;
    /** Voice mode's own turn has ended here, and the chat is still putting it away. */
    let settling = false;
    /** A turn voice mode didn't send was told to stop: said once it has. */
    let stoppingOther = false;
    let asking = false;
    /** A spoken answer is on its way to GAIA. */
    let answering = false;
    /** A sheet needs an answer on screen: the recognizer stays off until it is gone. */
    let held = false;
    /** The request the open question is about. */
    let askedId: string | undefined;
    /** Counts the requests GAIA asked about, and which of them the words being heard were begun on. */
    let asks = 0;
    let begunAsk = 0;
    /** What the recognizer last showed of the utterance it is hearing. */
    let lastPartial = '';
    /** What a yes could allow when the words being heard were begun: when the recognizer first hears speech, or at the press in push to talk. */
    let begunOn: string | null = null;
    let begun = false;
    let begunAt = 0;
    /** They began after GAIA finished asking, with the room quiet since. */
    let afterSpeech = false;
    /** GAIA's voice may be in what is being heard: it talked while the words were said, or just before. */
    let overVoice = false;
    /** When GAIA last fell silent. */
    let quietSince = -Infinity;
    /** The recognizer is on, from a listen call until its final, error or cancel. */
    let listening = false;
    let endpoint: ReturnType<typeof setTimeout> | null = null;
    // What GAIA is saying: utterances queued on the phone's voice, and their words for the captions.
    let queued: { kind: 'spoken' | 'status'; words: number }[] = [];
    let started: string[] = [];
    let ended = 0;
    let unsaid = '';
    /** The reply stopped speaking (barge-in or failure); the rest of it is captioned only. */
    let silenced = false;
    /** Counts replies (a turn or a fixed line); a failed voice is noted once per reply, not once per chunk. */
    let reply = 0;
    let failureNotedFor = -1;
    let replyComplete = false;
    let spokenSoFar = '';
    let spokeThisTurn = false;
    let answerRow: number | null = null;
    let rowId = 0;
    let attention: ReturnType<typeof setTimeout> | null = null;
    let standbyClock: ReturnType<typeof setTimeout> | null = null;
    let awake = false;
    const levels = { mic: 0, speech: 0 };
    const levelListeners = new Set<(l: typeof levels) => void>();

    const addRow = (row: Omit<VoiceLogRow, 'id'>): number => {
        const id = ++rowId;
        set((s) => ({ log: [...s.log, { ...row, id }] }));
        return id;
    };
    const patchRow = (id: number, patch: Partial<VoiceLogRow>) => set((s) => ({ log: s.log.map((r) => (r.id === id ? { ...r, ...patch } : r)) }));
    const note = (key: MessageKey) => addRow({ kind: 'note', text: t(key) });

    const speaks = () => !!status?.speaks;
    const pushToTalk = () => get().pushToTalk;
    const wakeWord = () => !!status?.wake_word && !pushToTalk();
    const speaking = () => started.length > ended;
    /** Whether GAIA has finished asking and the room has been quiet since. */
    const clearToAnswer = () => asking && queued.length === ended && Date.now() - quietSince >= ANSWER_TAIL_MS;

    function emitLevels(): void {
        for (const listener of levelListeners) listener(levels);
    }

    /** Where the loop rests when nobody has the floor. */
    function resting(): VoicePhase {
        if (userPaused) return 'paused';
        if (pushToTalk()) return get().holding ? 'listening' : 'ptt_idle';
        return 'listening';
    }

    function syncAwake(): void {
        const s = get();
        const want = alive && s.open && !s.error && s.phase !== 'paused';
        if (want === awake) return;
        awake = want;
        deps.keepAwake(want);
    }

    function setStandby(on: boolean): void {
        if (standbyClock) clearTimeout(standbyClock);
        standbyClock = null;
        if (get().standby !== on) set({ standby: on });
        if (!on) return;
        // Standby keeps the recognizer on; on a phone left on a table that has to end.
        standbyClock = setTimeout(() => {
            standbyClock = null;
            if (alive && get().standby && get().phase !== 'paused') pause('standby');
        }, deps.standbyPauseMs ?? STANDBY_PAUSE_MS);
    }

    /** The user has GAIA's attention: now, and for a while after she is done. */
    function attend(): void {
        if (attention) clearTimeout(attention);
        attention = null;
        setStandby(false);
        if (!wakeWord()) return;
        attention = setTimeout(() => {
            attention = null;
            if (!alive) return;
            // She is still working or talking: the clock starts when she is done.
            if (get().turnRunning || get().phase === 'speaking' || asking) attend();
            else setStandby(true);
        }, FOLLOW_UP_MS);
    }

    // ---- listening -------------------------------------------------------------------------------------------------

    function clearEndpoint(): void {
        if (endpoint) clearTimeout(endpoint);
        endpoint = null;
    }

    /** Listens whenever the floor is open: hands-free between turns and while GAIA speaks, push to talk only while held. */
    function listen(): void {
        if (!alive || !running || held || listening || userPaused || get().error) return;
        if (pushToTalk() && !get().holding) return;
        const id = current;
        listening = true;
        lastPartial = '';
        if (!pushToTalk()) {
            begun = false;
            begunOn = null;
            overVoice = false;
            afterSpeech = false;
        }
        speech.listen({ tag: deps.tag, partials: true }).catch((err: unknown) => {
            if (current !== id) return;
            listening = false;
            if (isSpeechUnavailable(err)) fail({ code: 'speech_unavailable', unavailable: err });
            else fail({ code: 'asr_failed', detail: messageOf(err) });
        });
    }

    function stopListening(): void {
        clearEndpoint();
        if (!listening) return;
        listening = false;
        speech.cancelListening().catch((err: unknown) => console.warn("[voice] couldn't stop the phone's recognizer", err));
        levels.mic = 0;
        emitLevels();
    }

    /** Asks the recognizer for its final words; the `final` event carries them. */
    function endUtterance(): void {
        clearEndpoint();
        if (!listening) return;
        speech.stopListening().catch((err: unknown) => {
            listening = false;
            fail({ code: 'asr_failed', detail: messageOf(err) });
        });
    }

    /** GAIA is talking, is about to, or was a moment ago; or the app played anything else. */
    const voiceInRoom = () => queued.length > ended || Date.now() - quietSince < ECHO_TAIL_MS || soundSince(Date.now() - ECHO_TAIL_MS + 1);

    /** The user's words start here. Hands-free, words that start under GAIA's voice may be its own. */
    function begin(): void {
        begun = true;
        begunAt = Date.now();
        overVoice = !pushToTalk() && voiceInRoom();
        begunOn = overVoice ? null : host.allowable();
        afterSpeech = clearToAnswer();
        begunAsk = asks;
    }

    function onSpeechStart(): void {
        if (listening && !begun) begin();
    }

    function onPartial(text: string): void {
        if (!listening) return;
        if (!begun && text.trim()) begin();
        lastPartial = text;
        set({ heard: text, heardPartial: true });
        if (speaking() && words(text) >= BARGE_IN_WORDS) {
            bargeIn();
            if (get().phase === 'speaking') set({ phase: 'listening' });
        }
        // Hands-free, a pause ends the utterance; push to talk ends it on release.
        if (pushToTalk()) return;
        clearEndpoint();
        endpoint = setTimeout(endUtterance, endpointDelay(status?.silence_ms));
    }

    function onRecognized(raw: string): void {
        clearEndpoint();
        listening = false;
        levels.mic = 0;
        emitLevels();
        onFinal(raw);
        listen();
    }

    function onListenError(error: SpeechListenError): void {
        clearEndpoint();
        listening = false;
        if (error.reason === 'failed') fail({ code: 'asr_failed', detail: error.detail });
        else fail({ code: 'speech_unavailable', unavailable: error });
    }

    // ---- speaking --------------------------------------------------------------------------------------------------

    function lightCaptions(): void {
        const caption = get().caption;
        if (!caption || caption.lit === Infinity) return;
        let lit = 0;
        for (let i = 0; i < ended && i < queued.length; i++) if (queued[i]!.kind === caption.kind) lit += queued[i]!.words;
        lit = Math.min(lit, words(caption.text));
        if (lit !== caption.lit) set({ caption: { ...caption, lit } });
    }

    function captionsDone(): void {
        const caption = get().caption;
        if (caption) set({ caption: { ...caption, lit: Infinity } });
    }

    /** Queues `text` on the phone's voice; nothing is said while the reply is silenced. */
    function say(text: string, kind: 'spoken' | 'status'): void {
        if (!speaks() || silenced) return;
        queued.push({ kind, words: words(text) });
        // The microphone hears this too, so what is being said can't allow anything.
        overVoice = true;
        begunOn = null;
        const id = current;
        const mine = reply;
        const { voiceId, rate } = deps.voice();
        speech.speak(text, { tag: deps.tag, voiceId: voiceId ?? undefined, rate }).catch((err: unknown) => {
            if (current !== id || !alive) return;
            console.warn('[voice] the phone could not speak a reply', err);
            if (failureNotedFor !== mine) {
                failureNotedFor = mine;
                note('voice.error.tts_failed');
            }
            bargeIn();
            const { phase, turnRunning } = get();
            // A reply that finished before the failure has nothing left to wait for.
            if (phase === 'speaking' || (phase === 'thinking' && !turnRunning)) set({ phase: turnRunning ? 'thinking' : resting() });
        });
    }

    /** Speaks the whole sentences waiting, and with `all` the rest too. */
    function flushSpoken(all: boolean): void {
        const { sentences, rest } = splitSentences(unsaid);
        for (const sentence of sentences) say(sentence, 'spoken');
        unsaid = rest;
        if (all && unsaid.trim()) say(unsaid.trim(), 'spoken');
        if (all) unsaid = '';
    }

    function onSpeakStart(utteranceId: string): void {
        if (!alive || started.length >= queued.length) return;
        started.push(utteranceId);
        levels.speech = 0.6;
        emitLevels();
        if (get().phase !== 'speaking') set({ phase: 'speaking' });
    }

    function onSpeakEnd(utteranceId: string): void {
        quietSince = Date.now();
        if (!alive || !started.includes(utteranceId)) return;
        ended += 1;
        lightCaptions();
        if (speaking() || ended < queued.length) return;
        quietSince = Date.now();
        levels.speech = 0;
        emitLevels();
        if (get().phase === 'speaking') set({ phase: get().turnRunning ? 'thinking' : resting() });
        // More of the reply may still be on its way.
        if (get().turnRunning && !replyComplete) return;
        captionsDone();
        attend();
    }

    /** Barge-in: silence GAIA here, and say nothing more of this reply. */
    function bargeIn(): void {
        const talking = queued.length > ended;
        if (talking) quietSince = Date.now();
        // Forgotten first, so the ends the stop reports aren't taken for the reply finishing.
        queued = [];
        started = [];
        ended = 0;
        unsaid = '';
        silenced = true;
        if (talking) speech.stopSpeaking().catch((err: unknown) => console.warn("[voice] couldn't stop the phone's voice", err));
        levels.speech = 0;
        emitLevels();
        captionsDone();
    }

    function setAsking(on: boolean): void {
        asking = on;
    }

    /** Say a fixed line out loud, or caption it when this language has no voice. */
    function sayLine(key: MessageKey): void {
        if (speaks()) {
            silenced = false;
            reply += 1;
            say(t.bare(key), 'status');
            set({ caption: { kind: 'status', text: t.bare(key), lit: 0 } });
        } else {
            set({ caption: { kind: 'status', text: t(key), lit: Infinity } });
        }
    }

    // ---- turns -----------------------------------------------------------------------------------------------------

    function startTurn(text: string): void {
        // A new request never plays under the end of the last answer.
        if (queued.length > ended) bargeIn();
        queued = [];
        started = [];
        ended = 0;
        unsaid = '';
        silenced = false;
        reply += 1;
        replyComplete = false;
        spokenSoFar = '';
        spokeThisTurn = false;
        answerRow = null;
        set({ turnRunning: true, waiting: false, phase: 'thinking', caption: null });
        // A turn outlives the screen when voice mode closes mid-answer; it then writes nothing here.
        const own =
            <A extends unknown[]>(fn: (...args: A) => void) =>
            (...args: A) => {
                if (alive) fn(...args);
            };
        const tap = new VoiceTurnTap(
            {
                spokenPiece: own((piece) => {
                    spokenSoFar += piece;
                    spokeThisTurn = true;
                    const shown = collapse(spokenSoFar);
                    if (speaks() && !silenced) {
                        unsaid += piece;
                        flushSpoken(false);
                        const caption = get().caption;
                        set({ caption: { kind: 'spoken', text: shown, lit: caption?.kind === 'spoken' ? caption.lit : 0 } });
                    } else {
                        set({ caption: { kind: 'spoken', text: shown, lit: Infinity } });
                    }
                }),
                spokenComplete: own(() => {
                    replyComplete = true;
                    flushSpoken(true);
                }),
                statusLine: own((line) => {
                    addRow({ kind: 'status', text: line });
                    if (speaks() && status?.status_updates) {
                        say(line, 'status');
                        set({ caption: { kind: 'status', text: collapse(line), lit: 0 } });
                    } else if (!speaks()) {
                        set({ caption: { kind: 'status', text: line, lit: Infinity } });
                    }
                }),
                toolStarted: own((step) => {
                    addRow({ kind: 'tool', text: '', tool: step.tool, step, label: toolRowText(step, t), done: false });
                }),
                toolDetailed: own((updates) => {
                    const row = [...get().log].reverse().find((r) => r.kind === 'tool' && !r.done);
                    if (!row?.step) return;
                    const step = { ...row.step, ...updates };
                    patchRow(row.id, { step, label: toolRowText(step, t) });
                }),
                needsYou: own((kind, id) => {
                    // A permission can be answered out loud; a question card is answered on screen.
                    const key = kind === 'permission' ? 'voice.askYesNo' : 'voice.needsYou';
                    if (kind === 'permission') {
                        askedId = id;
                        asks += 1;
                        setAsking(true);
                    }
                    set({ waiting: true });
                    note(key);
                    sayLine(key);
                    deps.announce(t(key));
                }),
                resumed: own(() => set({ waiting: false })),
                toolFinished: own((result, ok, event) => {
                    setAsking(false);
                    // A setting GAIA just changed is heard in this very reply.
                    if (ok) refreshSettings();
                    const row = [...get().log].reverse().find((r) => r.kind === 'tool' && !r.done);
                    const image = ok ? imageIn(result) : undefined;
                    if (!row) return;
                    // Worded from the finished step, so it reads as the chat's row does.
                    const step = row.step && {
                        ...row.step,
                        ...(event.type === 'tool_result' ? toolResultUpdates(event) : { active: false, success: ok }),
                    };
                    patchRow(row.id, {
                        done: true,
                        ok,
                        ...(step ? { step, label: toolRowText(step, t) } : {}),
                        ...(result ? { result } : {}),
                        ...(image ? { image } : {}),
                    });
                }),
                detail: own((detail) => {
                    const text = detail.trim();
                    if (!text) {
                        if (answerRow !== null) set((s) => ({ log: s.log.filter((r) => r.id !== answerRow) }));
                        answerRow = null;
                    } else if (answerRow === null) {
                        answerRow = addRow({ kind: 'answer', text });
                    } else {
                        patchRow(answerRow, { text });
                    }
                }),
                finished: own((outcome: TurnOutcome) => endTurn(outcome)),
            },
            deps.buildStep,
        );
        if (!host.sendTurn(text, tap)) {
            // The chat is busy with a typed message; this goes when it ends.
            pending.push(text);
            set({ turnRunning: false, phase: resting() });
        }
    }

    function endTurn(outcome: TurnOutcome): void {
        setAsking(false);
        refreshSettings();
        set({ turnRunning: false, waiting: false });
        settling = host.running();
        replyComplete = true;
        if (outcome.failed) {
            bargeIn();
            const why = host.failedAs?.();
            const text = why ? t(why) : outcome.reason ? failureLine(t, outcome.reason) : t('voice.turnFailed');
            addRow({ kind: 'note', text });
            set({ caption: { kind: 'status', text, lit: Infinity } });
            if (why) deps.announce(text);
        } else if (outcome.stopped) {
            // Stopped by the user's own new words: that turn follows, so no notice.
            if (!replacing) note('voice.stopped');
            bargeIn();
        } else if (!spokeThisTurn) {
            if (outcome.missing) console.warn('voice_reply.missing_spoken: the answer had no <spoken> block');
            if (speaks()) {
                silenced = false;
                say(t.bare('voice.missingSpoken'), 'spoken');
                set({ caption: { kind: 'spoken', text: t.bare('voice.missingSpoken'), lit: 0 } });
            } else {
                set({ caption: { kind: 'spoken', text: t('voice.missingSpoken'), lit: Infinity } });
            }
        } else {
            flushSpoken(true);
        }
        replacing = false;
        // With speech still owed, its last end moves the phase on.
        if (queued.length === ended) {
            captionsDone();
            if (get().phase !== 'paused') set({ phase: resting() });
        }
        attend();
        const next = pending.splice(0).join(' ').trim();
        if (next) startTurn(next);
    }

    function earcon(): void {
        if (status?.chime) deps.haptic();
    }

    const readAloud = () => !pushToTalk() && host.screenReader();

    /** Why a spoken yes wasn't taken: the request itself, or, when it could be allowed now, how the yes was heard. */
    function whyNot(): MessageKey | false {
        if (host.allowable() === null) return host.notAllowed();
        if (readAloud()) return 'mobileApp.voice.answerOnScreen';
        return overVoice || !begun || !afterSpeech ? 'mobileApp.voice.answerAgain' : host.notAllowed();
    }

    /** A request waits that GAIA hasn't asked about out loud: only the screen can answer it. */
    const waitsOnScreen = () => !asking && !answering && host.notAllowed() !== false;

    /** Takes words said while such a request waits: they can't answer it, and mustn't be sent once it is over. */
    function leftToScreen(text: string): boolean {
        if (!waitsOnScreen()) return false;
        const verdict = spokenApproval({ text, afterSpeech: false, begunOn: null, now: null, spokenLines: [t.bare('voice.needsYou')] });
        if (verdict === 'ignore') return true;
        if (verdict === 'unclear' && overVoice && !pushToTalk()) {
            // Most likely GAIA's own voice: shown, since saying it again would answer itself.
            set({ caption: { kind: 'status', text: t('voice.needsYou'), lit: Infinity } });
            return true;
        }
        addRow({ kind: 'user', text });
        sayLine('voice.needsYou');
        return true;
    }

    /** Takes a stop word said over a turn voice mode didn't send, and stops that turn. */
    function stopsOther(text: string): boolean {
        if (settling || !host.running()) return false;
        const onScreen = waitsOnScreen();
        // A "no" alone may be meant for the request.
        const rest = afterStopWord(onScreen ? text.replace(/^\W*(?:no\b\W*)+/i, '') : text);
        if (rest === null) return false;
        addRow({ kind: 'user', text });
        if (rest && !onScreen) pending.push(rest);
        bargeIn();
        set({ caption: null });
        stoppingOther = true;
        host.stopTurn();
        return true;
    }

    /** Another sound the app made while the words were said may be in them, as GAIA's own voice may. */
    function noteOtherSound(): void {
        if (!begun || pushToTalk() || !soundSince(begunAt)) return;
        overVoice = true;
        begunOn = null;
    }

    /** Gives the open request its answer. */
    function answerRequest(text: string, allow: boolean): void {
        addRow({ kind: 'user', text });
        setAsking(false);
        answering = true;
        const sent = host.answerPermission(allow, (refusal) => {
            answering = false;
            if (!alive) return;
            if (!refusal) {
                note(allow ? 'voice.allowed' : 'voice.denied');
                return;
            }
            // The turn may have ended meanwhile.
            if (refusal.open && host.notAllowed() !== false) setAsking(true);
            sayLine(refusal.line);
        });
        if (sent) set({ phase: 'thinking' });
        else answering = false;
    }

    /**
     * The recognizer showed words but ended with none. Denies the open request when they were a no and nothing else, begun
     * after GAIA finished asking about it. There is no way to allow from here.
     */
    function deniedUnfinished(): boolean {
        if (!get().turnRunning || !asking || host.notAllowed() === false || !begun || begunAsk !== asks) return false;
        noteOtherSound();
        if (!afterSpeech || overVoice || readAloud() || !onlyRefuses(lastPartial)) return false;
        const text = lastPartial.trim();
        set({ heard: text });
        if (!pushToTalk()) earcon();
        answerRequest(text, false);
        return true;
    }

    function onFinal(raw: string): void {
        const text = raw.trim();
        set({ heard: text, heardPartial: false });
        if (!text) {
            if (deniedUnfinished()) return;
            if (!get().turnRunning && get().phase === 'thinking') set({ phase: resting() });
            return;
        }
        if (!pushToTalk()) earcon();
        if (get().turnRunning && asking) {
            noteOtherSound();
            const quietly = afterSpeech && !overVoice;
            const verdict = spokenApproval({
                text,
                afterSpeech: quietly,
                begunOn: begun && !readAloud() ? begunOn : null,
                now: host.allowable(),
                askedId,
                spokenLines: [t.bare('voice.askYesNo'), t.bare('voice.yesOrNo')],
            });
            // Most likely GAIA's own voice, and asking again would answer itself: the card stays, and the phone keeps listening.
            if (verdict === 'ignore' || (verdict === 'unclear' && !quietly && !pushToTalk())) return;
            if (verdict === 'unclear' || verdict === 'refused') {
                addRow({ kind: 'user', text });
                const why = verdict === 'unclear' ? 'voice.yesOrNo' : whyNot();
                if (why) sayLine(why);
                else setAsking(false);
                return;
            }
            answerRequest(text, verdict === 'allow');
            return;
        }
        if (get().turnRunning) {
            if (afterStopWord(text) === null && leftToScreen(text)) return;
            // "mm-hm" while GAIA works is not a new request.
            if (isBackchannel(text)) return;
            addRow({ kind: 'user', text });
            const rest = afterStopWord(text);
            if (rest === null) {
                // Talk in the room while she works waits its turn; it never cancels the work.
                pending.push(text);
                return;
            }
            const onScreen = waitsOnScreen();
            if (rest && !onScreen) pending.push(rest);
            if (!replacing) {
                // With nothing to follow it, the stop gets its notice.
                replacing = !onScreen;
                bargeIn();
                host.stopTurn();
            }
            return;
        }
        let said = text;
        if (asksForQuiet(text)) {
            addRow({ kind: 'user', text });
            const already = get().standby;
            if (attention) clearTimeout(attention);
            attention = null;
            setStandby(true);
            set({ phase: resting() });
            if (!already) {
                note('voice.standbyOn');
                sayLine('voice.standbyOn');
            }
            return;
        }
        if (get().standby) {
            const rest = afterName(text);
            if (rest === null) {
                // Heard, not sent: say why, so silence doesn't look broken.
                set({ heard: '', heardPartial: false, phase: resting(), caption: { kind: 'status', text: t('voice.sayName'), lit: Infinity } });
                return;
            }
            attend();
            if (!rest) {
                addRow({ kind: 'user', text });
                sayLine('voice.standbyOff');
                set({ phase: resting() });
                return;
            }
            said = rest;
        }
        if (stopsOther(said) || leftToScreen(said)) {
            set({ phase: resting() });
            return;
        }
        addRow({ kind: 'user', text: said });
        startTurn(said);
    }

    // ---- session ---------------------------------------------------------------------------------------------------

    function endSession(): void {
        running = false;
        current = null;
        stopListening();
        if (queued.length > ended) bargeIn();
        asking = false;
    }

    function fail(failure: PhoneVoiceFailure): void {
        console.warn(`Voice mode stopped: ${failure.code}`, failure.detail ?? '');
        endSession();
        if (attention) clearTimeout(attention);
        attention = null;
        setStandby(false);
        set({ error: failure, phase: 'paused', pausedBy: null, holding: false });
        // The can't-run-on-this-phone screen speaks for itself.
        if (failure.code !== 'speech_unavailable') deps.announce(t(voiceErrorText(failure.code, Platform.OS).title));
    }

    /** Pause: the recognizer goes off, and only a tap brings it back. */
    function pause(by: VoicePausedBy): void {
        if (by === 'user' || by === 'standby') {
            userPaused = true;
            set({ muted: true });
        } else {
            // Gone to the background or interrupted: the phone stopped listening and speaking; a tap starts over.
            if (queued.length > ended) bargeIn();
            running = false;
        }
        stopListening();
        if (attention) clearTimeout(attention);
        attention = null;
        setStandby(false);
        useVoiceStore.getState().pause(by);
        deps.announce(by === 'standby' ? t('mobileApp.voice.standbyPaused') : t('voice.state.paused'));
    }

    async function connect(): Promise<void> {
        if (!alive) return;
        const id = newId();
        current = id;
        running = false;
        set({ error: null, phase: 'warming', pausedBy: null });
        let saved: VoiceSettings;
        let canSpeak: boolean;
        try {
            [saved, canSpeak] = await Promise.all([
                deps.readSettings ? deps.readSettings() : Promise.resolve(OFFLINE_VOICE_SETTINGS as VoiceSettings),
                speech.speechAvailability(deps.tag).then((a) => a.ok),
            ]);
            status = statusOf(saved, deps.tag, canSpeak);
        } catch (err) {
            if (current !== id) return;
            const invalid = invalidReply(err);
            if (invalid) fail({ code: 'settings_invalid', detail: invalid.fields.join(', ') });
            else fail({ code: err instanceof GaiaNetworkError ? 'session_lost' : 'bad_request', detail: messageOf(err) });
            return;
        }
        if (current !== id || !alive) return;
        const ptt = status.turn_taking === 'push_to_talk';
        set({ status, pushToTalk: ptt, captions: status.speaks ? status.captions : true });
        running = true;
        set({ phase: resting() });
        attend();
        listen();
    }

    const subs = [
        speech.addListener('speechStart', () => {
            if (alive) onSpeechStart();
        }),
        speech.addListener('partial', ({ text }) => {
            if (alive) onPartial(text);
        }),
        speech.addListener('final', ({ text }) => {
            if (alive && listening) onRecognized(text);
        }),
        speech.addListener('listenError', (error) => {
            if (alive && listening) onListenError(error);
        }),
        speech.addListener('level', ({ rms }) => {
            if (!alive || !listening) return;
            levels.mic = rms;
            emitLevels();
        }),
        speech.addListener('speakStart', ({ utteranceId }) => onSpeakStart(utteranceId)),
        speech.addListener('speakEnd', ({ utteranceId }) => onSpeakEnd(utteranceId)),
    ];
    const unwatch = useVoiceStore.subscribe(syncAwake);

    function applySettings(saved: VoiceSettings): void {
        if (!status) return;
        const before = status;
        status = statusOf(saved, before.language, before.speaks);
        set({ status, ...(saved.captions !== before.captions && speaks() ? { captions: saved.captions } : {}) });
        if (saved.wake_word !== before.wake_word) attend();
    }

    function settingsFailed(what: string, err: unknown): void {
        const invalid = invalidReply(err);
        if (invalid) {
            if (alive) fail({ code: 'settings_invalid', detail: invalid.fields.join(', ') });
            return;
        }
        console.warn(what, err);
    }

    function refreshSettings(): void {
        const read = deps.readSettings;
        if (!read) return;
        read()
            .then((saved) => {
                if (alive) applySettings(saved);
            })
            .catch((err: unknown) => settingsFailed('Voice settings could not be re-read', err));
    }

    function save(change: VoiceSettingsUpdate, what: string): void {
        const write = deps.saveSettings;
        if (!write) {
            // No PC to keep them: the change holds for this session.
            if (status) applySettings({ ...status, ...change } as VoiceSettings);
            return;
        }
        write(change)
            .then((saved) => {
                if (alive) applySettings(saved);
            })
            .catch((err: unknown) => settingsFailed(what, err));
    }

    /** From any pause: a user or standby pause listens again; an error or a pause from the phone starts the session over. */
    function resume(): void {
        userPaused = false;
        set({ muted: false });
        if (get().error || !running) {
            useVoiceStore.getState().resume();
            void connect();
            return;
        }
        if (get().pausedBy) useVoiceStore.getState().resume();
        set({ phase: resting() });
        attend();
        listen();
    }

    function retry(): void {
        endSession();
        userPaused = false;
        set({ muted: false });
        void connect();
    }

    return {
        /** Open voice mode on its chat. The mic and speech permissions must already be granted. */
        start(): void {
            alive = true;
            userPaused = false;
            pending = [];
            useVoiceStore.getState().begin(deps.chatId, { offline: !!deps.offline });
            syncAwake();
            void connect();
        },

        close(): void {
            if (!alive) return;
            endSession();
            alive = false;
            if (attention) clearTimeout(attention);
            if (standbyClock) clearTimeout(standbyClock);
            attention = null;
            standbyClock = null;
            for (const sub of subs) sub.remove();
            unwatch();
            levelListeners.clear();
            if (awake) deps.keepAwake(false);
            awake = false;
            useVoiceStore.getState().reset();
        },

        /** The big button: pause, resume, interrupt or stop, by state. */
        primaryAction(): void {
            const phase = get().phase;
            if (phase === 'speaking') {
                bargeIn();
                set({ phase: get().turnRunning ? 'thinking' : resting() });
            } else if (phase === 'thinking') {
                if (get().turnRunning) host.stopTurn();
                bargeIn();
            } else if (phase === 'listening' && !pushToTalk()) {
                pause('user');
            } else if (phase === 'paused') {
                resume();
            }
        },

        /** Mute or unmute; GAIA keeps talking and working. Muted, the recognizer is off. */
        toggleMute(): void {
            if (get().error || pushToTalk()) return;
            if (userPaused) {
                resume();
                return;
            }
            userPaused = true;
            stopListening();
            set({ muted: true });
            if (get().phase === 'listening') {
                useVoiceStore.getState().pause('user');
                deps.announce(t('voice.state.paused'));
            }
        },

        holdStart(): void {
            if (!pushToTalk() || get().holding || get().error) return;
            // GAIA stops before the press counts, so only the user is heard.
            if (queued.length > ended) bargeIn();
            // Words still being finalized from the last press keep that press as their start.
            if (!listening) begin();
            userPaused = false;
            deps.haptic();
            set({ muted: false, holding: true, phase: 'listening', heard: '', heardPartial: true });
            listen();
        },

        holdEnd(): void {
            if (!get().holding) return;
            deps.haptic();
            set({ holding: false, phase: 'thinking' });
            endUtterance();
        },

        /** A press-and-hold that ended too soon to be speech: stops listening and sends nothing. */
        holdCancel(): void {
            if (!get().holding) return;
            deps.haptic();
            stopListening();
            set({ holding: false, phase: 'ptt_idle', heard: '', heardPartial: false });
        },

        /** The phone took the mic or the screen: the app went to the background, or a call came in. */
        pauseFor(by: Exclude<VoicePausedBy, 'user' | 'standby'>): void {
            if (!alive || get().phase === 'paused' || get().error) return;
            pause(by);
        },

        /** Stops listening while a sheet over voice mode waits for a tap, and listens again after. */
        hold(on: boolean): void {
            if (held === on) return;
            held = on;
            if (on) {
                stopListening();
                set({ heard: '', heardPartial: false });
            } else listen();
        },

        resume,
        retry,

        setChime(on: boolean): void {
            save({ chime: on }, 'The chime setting could not be saved');
        },

        setWakeWord(on: boolean): void {
            save({ wake_word: on }, 'The wake word setting could not be saved');
        },

        setCaptions(on: boolean): void {
            // Shown, not spoken: captions stay on.
            if (status && !speaks()) return;
            set({ captions: on });
        },

        /** A turn of the chat ended, whoever sent it; told at once, since the next may begin before the screen is drawn. */
        turnEnded(stopped: boolean): void {
            settling = false;
            if (stoppingOther && stopped && pending.length === 0) {
                note('voice.stopped');
                set({ caption: { kind: 'status', text: t('voice.stopped'), lit: Infinity } });
            }
            stoppingOther = false;
        },

        /** The chat finished a typed turn: send what was said meanwhile. */
        chatIdle(): void {
            if (get().turnRunning || pending.length === 0) return;
            const next = pending.splice(0).join(' ').trim();
            if (next) startTurn(next);
        },

        /** Levels the shape follows, 0..1. */
        onLevels(listener: (l: { mic: number; speech: number }) => void): () => void {
            levelListeners.add(listener);
            return () => levelListeners.delete(listener);
        },
    };
}

