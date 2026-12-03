// Copyright(C) 2026 Advanced Micro Devices, Inc. All rights reserved.
// SPDX-License-Identifier: MIT

/**
 * Voice mode's turn loop on the phone: the web controller's loop, driving the native voice engine instead of an
 * AudioContext and a WebSocket. Each utterance goes out as an ordinary chat turn with `reply_style: "voice"`; the
 * reply's spoken block is forwarded for speech, and the user can talk over it. Writes what the screen shows into
 * `useVoiceStore`.
 */

import { Platform } from 'react-native';

import type { MessageKey } from '@webui/i18n/registry';
import { afterName, afterStopWord, asksForQuiet, FOLLOW_UP_MS, imageIn, isBackchannel, yesOrNo } from '@webui/voice/conversationRules.core';
import { isVoiceErrorCode, type ClientMessage, type ServerEvent, type SpeakKind, type VoiceFailure } from '@webui/voice/protocol';
import { VoiceTurnTap, type StepBuilder, type TurnOutcome } from '@webui/voice/turnTap.core';
import { toolRowText } from '@webui/utils/agentActivity.core';
import { VoiceReplyInvalidError } from '@webui/utils/voiceReply.core';

import type { StreamEvent, VoiceSettings, VoiceSettingsUpdate, VoiceStatus } from '@/api/client.types';
import { GaiaNetworkError } from '@/api/errors';
import { translator, type Translate } from '@/i18n/useT';
import { useVoiceStore, type PhoneVoiceFailure, type VoiceLogRow, type VoicePausedBy, type VoicePhase } from '@/state/voice';

import { closedOutcome, failureAfterRefusal, openOutcome } from '../../../modules/gaia-transport/voice';

import type { GaiaVoiceNative, VoiceClosed, VoicePaused, VoicePlayback, VoiceServerMessage } from './voiceNative';
import { voiceErrorText } from './voiceErrors';

/** In standby this long without hearing "Hey GAIA", voice mode pauses like Pause does. */
export const STANDBY_PAUSE_MS = 5 * 60_000;

export interface VoiceHost {
    /** Send `text` as this chat's next message, spoken style. False when the chat can't take it now. */
    sendTurn(text: string, tap: VoiceTurnTap): boolean;
    /** Stop the running turn, as the Stop button does. */
    stopTurn(): void;
    /** Answer this chat's open permission prompt. False when there is none. */
    answerPermission(allow: boolean): boolean;
}

export interface VoiceLoopDeps {
    engine: GaiaVoiceNative;
    host: VoiceHost;
    /** The chat voice mode belongs to. */
    chatId: string;
    /** The paired, pinned PC; null on any other connection, where voice can't run. */
    target: { pcId: string; url: string } | null;
    readStatus(): Promise<VoiceStatus>;
    readSettings(): Promise<VoiceSettings>;
    saveSettings(change: VoiceSettingsUpdate): Promise<VoiceSettings>;
    downloadModel(model: string): Promise<unknown>;
    /** The UI language's translator; spoken lines are always English. */
    t: Translate;
    buildStep: StepBuilder;
    keepAwake(on: boolean): void;
    /** The light tap that goes with the earcon, and with a push-to-talk press and release. */
    haptic(): void;
    /** Read out once to a screen reader: only pauses, errors and approval cards. */
    announce(text: string): void;
    /** A network-level failure: the connection layer may pick another of the PC's addresses. */
    onNetworkFailure(): void;
    /** The PC revoked this phone mid-session. */
    onRevoked(): void;
    newId?(): string;
    /** How long standby lasts before it pauses; STANDBY_PAUSE_MS unless a gallery scene shortens it. */
    standbyPauseMs?: number;
}

/** Feeds a chat stream event to the voice tap the way the desktop's stream callbacks do. */
export function feedTap(tap: VoiceTurnTap, event: StreamEvent): void {
    if (event.type === 'chunk' || event.type === 'answer') tap.chunk(event);
    else if (event.type === 'done') tap.done(event);
    else if (event.type === 'error') tap.error();
    else tap.agentEvent(event);
}

const messageOf = (err: unknown): string => (err instanceof Error ? err.message : String(err));

/** An unusable settings or status reply, however the data layer wrapped it. */
function invalidReply(err: unknown): VoiceReplyInvalidError | null {
    if (err instanceof VoiceReplyInvalidError) return err;
    const cause = (err as { cause?: unknown } | null)?.cause;
    return cause instanceof VoiceReplyInvalidError ? cause : null;
}

/** A field the strict reply check already required, though the generated type calls it optional. */
function present<T>(value: T | null | undefined, source: 'settings' | 'status', field: string): T {
    if (value === undefined || value === null) throw new VoiceReplyInvalidError(source, [field]);
    return value;
}

function failureFromStatus(status: VoiceStatus): VoiceFailure {
    const code = isVoiceErrorCode(status.error_code) ? status.error_code : 'bad_request';
    const missing = present(status.models, 'status', 'models').filter((m) => !m.downloaded).map((m) => m.id).join(', ');
    return { code, detail: code === 'model_missing' ? missing : (status.error ?? undefined) };
}

const words = (text: string) => text.split(/\s+/).filter(Boolean).length;
const collapse = (text: string) => text.replace(/\s+/g, ' ').trim();

let sessionCount = 0;

export type VoiceLoop = ReturnType<typeof createVoiceLoop>;

export function createVoiceLoop(deps: VoiceLoopDeps) {
    const { engine, host, t } = deps;
    const en = translator('en');
    const set = useVoiceStore.setState;
    const get = useVoiceStore.getState;
    const newId = deps.newId ?? (() => `voice-${Date.now()}-${++sessionCount}`);

    let alive = false;
    /** The native session, from a resolved open until it pauses, closes or is closed. */
    let session: string | null = null;
    /** The session being opened or open; events for any other id are stale. */
    let current: string | null = null;
    let status: VoiceStatus | null = null;
    let userPaused = false;
    let pending: string[] = [];
    let replacing = false;
    let asking = false;
    let playing = false;
    let speechSent = false;
    let pushed = 0;
    let played = 0;
    let pieces: { kind: SpeakKind; words: number; start: number }[] = [];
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
    const wakeWord = () => !!status?.wake_word && !get().pushToTalk;

    function send(message: ClientMessage): void {
        if (session) engine.send(session, JSON.stringify(message));
    }

    function setMic(on: boolean): void {
        if (session) engine.setMuted(session, !on);
    }

    /** Where the loop rests when nobody has the floor. */
    function resting(): VoicePhase {
        if (userPaused) return 'paused';
        if (get().pushToTalk) return get().holding ? 'listening' : 'ptt_idle';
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
        // Standby still streams the mic to the PC; on a phone left on a table that has to end.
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

    /** Light caption words as their audio plays. */
    function tick(): void {
        const caption = get().caption;
        if (!caption || caption.lit === Infinity) return;
        const mine = pieces.filter((p) => p.kind === caption.kind);
        let lit = 0;
        for (const p of mine) {
            const next = pieces[pieces.indexOf(p) + 1];
            const end = next ? next.start : pushed;
            if (played >= end) lit += p.words;
            else if (played > p.start && end > p.start) lit += Math.floor((p.words * (played - p.start)) / (end - p.start));
        }
        lit = Math.min(lit, words(caption.text));
        if (lit !== caption.lit) set({ caption: { ...caption, lit } });
    }

    function captionsDone(): void {
        const caption = get().caption;
        if (caption) set({ caption: { ...caption, lit: Infinity } });
    }

    function finishSpeakingIfDone(): void {
        if (!speechSent || playing || played < pushed) return;
        speechSent = false;
        captionsDone();
        if (get().phase === 'speaking') set({ phase: get().turnRunning ? 'thinking' : resting() });
        attend();
    }

    /** Barge-in: silence GAIA here, then tell the server. */
    function bargeIn(): void {
        if (session) engine.interrupt(session);
        speechSent = false;
        captionsDone();
    }

    function setAsking(on: boolean): void {
        if (asking === on) return;
        asking = on;
        send({ type: 'expect', on });
    }

    /** Say a fixed line out loud, or caption it when this language has no voice. */
    function say(key: MessageKey): void {
        if (speaks()) send({ type: 'speak', text: en(key), kind: 'status' });
        else set({ caption: { kind: 'status', text: t(key), lit: Infinity } });
    }

    function startTurn(text: string): void {
        // A new request never plays under the end of the last answer.
        if (playing) bargeIn();
        spokenSoFar = '';
        spokeThisTurn = false;
        answerRow = null;
        pieces = [];
        set({ turnRunning: true, phase: 'thinking', caption: null });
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
                    if (speaks()) {
                        send({ type: 'speak', text: piece, kind: 'spoken' });
                        const caption = get().caption;
                        set({ caption: { kind: 'spoken', text: shown, lit: caption?.kind === 'spoken' ? caption.lit : 0 } });
                    } else {
                        set({ caption: { kind: 'spoken', text: shown, lit: Infinity } });
                    }
                }),
                spokenComplete: own(() => {
                    if (speaks()) send({ type: 'speak_end' });
                }),
                statusLine: own((line) => {
                    addRow({ kind: 'status', text: line });
                    if (speaks() && status?.status_updates) send({ type: 'speak', text: line, kind: 'status' });
                    else if (!speaks()) set({ caption: { kind: 'status', text: line, lit: Infinity } });
                }),
                toolStarted: own((step) => {
                    addRow({ kind: 'tool', text: '', tool: step.tool, label: toolRowText(step, t), done: false });
                    set((s) => ({ tools: s.tools + 1 }));
                }),
                needsYou: own((kind) => {
                    // A permission can be answered out loud; a question card is answered on screen.
                    const key = kind === 'permission' ? 'voice.askYesNo' : 'voice.needsYou';
                    if (kind === 'permission') setAsking(true);
                    note(key);
                    say(key);
                    deps.announce(t(key));
                }),
                toolFinished: own((result, ok) => {
                    setAsking(false);
                    // A setting GAIA just changed is heard in this very reply.
                    if (ok) refreshSettings();
                    const row = [...get().log].reverse().find((r) => r.kind === 'tool' && !r.done);
                    const image = ok ? imageIn(result) : undefined;
                    if (row) patchRow(row.id, { done: true, ok, ...(result ? { result } : {}), ...(image ? { image } : {}) });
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
        set({ turnRunning: false });
        if (outcome.failed) {
            note('voice.turnFailed');
            bargeIn();
        } else if (outcome.stopped) {
            // Stopped by the user's own new words: that turn follows, so no notice.
            if (!replacing) note('voice.stopped');
            bargeIn();
        } else if (!spokeThisTurn) {
            if (outcome.missing) console.warn('voice_reply.missing_spoken: the answer had no <spoken> block');
            if (speaks()) {
                send({ type: 'speak', text: en('voice.missingSpoken'), kind: 'spoken' });
                send({ type: 'speak_end' });
                set({ caption: { kind: 'spoken', text: t('voice.missingSpoken'), lit: 0 } });
            } else {
                set({ caption: { kind: 'spoken', text: t('voice.missingSpoken'), lit: Infinity } });
            }
        }
        replacing = false;
        if (get().phase !== 'speaking' && get().phase !== 'paused') set({ phase: resting() });
        attend();
        const next = pending.splice(0).join(' ').trim();
        if (next) startTurn(next);
    }

    function earcon(): void {
        if (status?.chime) deps.haptic();
    }

    function onFinal(raw: string): void {
        const text = raw.trim();
        set({ heard: text, heardPartial: false });
        if (!text) {
            if (!get().turnRunning && get().phase === 'thinking') set({ phase: resting() });
            return;
        }
        if (!get().pushToTalk) earcon();
        if (get().turnRunning && asking) {
            addRow({ kind: 'user', text });
            const answer = yesOrNo(text);
            if (answer === null || !host.answerPermission(answer)) {
                if (answer === null) say('voice.yesOrNo');
                else setAsking(false);
                return;
            }
            setAsking(false);
            note(answer ? 'voice.allowed' : 'voice.denied');
            set({ phase: 'thinking' });
            return;
        }
        if (get().turnRunning) {
            // "mm-hm" while GAIA works is not a new request.
            if (isBackchannel(text)) return;
            addRow({ kind: 'user', text });
            const rest = afterStopWord(text);
            if (rest === null) {
                // Talk in the room while she works waits its turn; it never cancels the work.
                pending.push(text);
                return;
            }
            if (rest) pending.push(rest);
            if (!replacing) {
                replacing = true;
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
                say('voice.standbyOn');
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
                say('voice.standbyOff');
                set({ phase: resting() });
                return;
            }
            said = rest;
        }
        addRow({ kind: 'user', text: said });
        startTurn(said);
    }

    function onEvent(event: ServerEvent, at: VoiceServerMessage): void {
        pushed = Math.max(pushed, at.pushed);
        played = Math.max(played, at.played);
        switch (event.type) {
            case 'ready':
                set({ phase: resting() });
                attend();
                return;
            case 'speech_started':
                // A sound is not yet an interruption: the server ducks, then decides.
                set({ heard: '', heardPartial: true });
                return;
            case 'barge_in':
                speechSent = false;
                captionsDone();
                if (get().phase === 'speaking') set({ phase: 'listening' });
                return;
            case 'holding':
                set({ heard: event.text, heardPartial: true });
                if (!get().turnRunning && get().phase === 'thinking') set({ phase: resting() });
                return;
            case 'ignored':
                set({ heard: '', heardPartial: false });
                if (!get().turnRunning && get().phase === 'thinking') set({ phase: resting() });
                return;
            case 'recovering':
                console.warn('Voice: the recognizer dropped; reopening it');
                if (!get().turnRunning && get().phase !== 'speaking') set({ phase: 'warming', heardPartial: false });
                return;
            case 'recovered':
                if (get().phase === 'warming') set({ phase: resting() });
                return;
            case 'partial':
                set({ heard: event.text, heardPartial: true });
                return;
            case 'speech_stopped':
                if (get().pushToTalk) earcon();
                if (!get().turnRunning && get().phase !== 'speaking') set({ phase: 'thinking' });
                return;
            case 'final':
                onFinal(event.text);
                return;
            case 'speaking':
                speechSent = false;
                set({ phase: 'speaking' });
                return;
            case 'spoken_piece':
                pieces.push({ kind: event.kind, words: words(event.text), start: at.pushed });
                if (event.kind === 'status') set({ caption: { kind: 'status', text: collapse(event.text), lit: 0 } });
                else if (get().caption?.kind !== 'spoken') set({ caption: { kind: 'spoken', text: collapse(spokenSoFar || event.text), lit: 0 } });
                return;
            case 'speaking_done':
                speechSent = true;
                finishSpeakingIfDone();
                return;
            case 'error':
                // Only tts_failed leaves the session running; the answer stays in text.
                note('voice.error.tts_failed');
                bargeIn();
                if (get().phase === 'speaking') set({ phase: get().turnRunning ? 'thinking' : resting() });
                return;
            case 'timing':
            case 'level':
            case 'duck':
            case 'flush':
            case 'speech_stopped_by_user':
            case 'limit':
            case 'closed':
                return;
        }
    }

    function onPlayback(event: VoicePlayback): void {
        pushed = event.pushed;
        played = event.played;
        playing = event.state === 'playing';
        tick();
        if (!playing) finishSpeakingIfDone();
    }

    function endSession(): void {
        session = null;
        current = null;
        playing = false;
        speechSent = false;
        pushed = 0;
        played = 0;
        pieces = [];
        asking = false;
    }

    function fail(failure: PhoneVoiceFailure): void {
        console.warn(`Voice mode stopped: ${failure.code}`, failure.detail ?? '');
        const id = current;
        endSession();
        if (id) void engine.close(id);
        if (attention) clearTimeout(attention);
        attention = null;
        setStandby(false);
        set({ error: failure, phase: 'paused', pausedBy: null, holding: false });
        deps.announce(t(voiceErrorText(failure.code, Platform.OS).title));
    }

    function onPaused(event: VoicePaused): void {
        endSession();
        if (event.error === 'mic_missing' || event.error === 'mic_busy') {
            fail({ code: event.error, detail: event.message });
            return;
        }
        pause(event.reason);
    }

    function onClosed(event: VoiceClosed): void {
        endSession();
        const outcome = closedOutcome(event);
        if (outcome.kind === 'revoked') {
            fail({ code: 'session_lost', detail: 'this phone was removed on the PC' });
            deps.onRevoked();
            return;
        }
        if (outcome.networkFailure) deps.onNetworkFailure();
        fail(outcome.failure);
    }

    /** Pause: the mic goes off, and only a tap brings it back. Native pauses arrive with the session already over. */
    function pause(by: VoicePausedBy): void {
        if (by === 'user' || by === 'standby') {
            userPaused = true;
            setMic(false);
            set({ muted: true });
        }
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
        set({ error: null, phase: 'warming', downloadError: null, pausedBy: null });
        const target = deps.target;
        if (!target) {
            fail({ code: 'needs_paired_pc' });
            return;
        }
        let read: VoiceStatus;
        try {
            read = await deps.readStatus();
        } catch (err) {
            if (current !== id) return;
            const invalid = invalidReply(err);
            if (invalid) fail({ code: 'settings_invalid', detail: invalid.fields.join(', ') });
            else fail({ code: err instanceof GaiaNetworkError ? 'session_lost' : 'lemonade_unreachable', detail: messageOf(err) });
            return;
        }
        if (current !== id) return;
        status = read;
        const pushToTalk = read.turn_taking === 'push_to_talk';
        set({ status: read, pushToTalk, captions: read.speaks ? get().captions : true });
        if (!read.ready) {
            fail(failureFromStatus(read));
            return;
        }
        if (read.volume === undefined || read.volume === null) {
            fail({ code: 'settings_invalid', detail: 'volume' });
            return;
        }
        const volume = read.volume / 100;
        try {
            await engine.open({
                id,
                pcId: target.pcId,
                url: target.url,
                purpose: 'voice',
                language: read.language,
                volume,
                muted: pushToTalk || userPaused,
            });
        } catch (err) {
            if (current !== id) return;
            await openRefused(err);
            return;
        }
        if (current !== id) {
            void engine.close(id);
            return;
        }
        session = id;
    }

    async function openRefused(err: unknown): Promise<void> {
        const outcome = openOutcome(err);
        if (outcome.kind === 'aborted' || outcome.kind === 'paused') return;
        if (outcome.kind === 'failure') {
            if (outcome.networkFailure) deps.onNetworkFailure();
            fail(outcome.failure);
            return;
        }
        // A pin mismatch, an unusable pairing or a refused handshake: the pinned status read routes the app into
        // its own pin-mismatch, re-pair or device-gone flow; the card says the session is lost either way.
        const me = current;
        let failure: VoiceFailure;
        try {
            failure = await failureAfterRefusal(deps.readStatus);
        } catch (probe) {
            failure = { code: 'session_lost', detail: `${outcome.kind}: ${messageOf(probe)}` };
        }
        if (current === me) fail(failure);
    }

    const subs = [
        engine.addListener('onVoiceEvent', (message) => {
            if (!alive || message.id !== current) return;
            let event: ServerEvent;
            try {
                event = JSON.parse(message.json) as ServerEvent;
            } catch (err) {
                throw new Error(`The voice engine passed a message that isn't JSON: ${message.json.slice(0, 80)}`, { cause: err });
            }
            onEvent(event, message);
        }),
        engine.addListener('onPlayback', (event) => {
            if (alive && event.id === current) onPlayback(event);
        }),
        engine.addListener('onLevel', (event) => {
            if (!alive || event.id !== current) return;
            levels.mic = event.mic;
            levels.speech = event.speech;
            for (const listener of levelListeners) listener(levels);
        }),
        engine.addListener('onPaused', (event) => {
            if (alive && event.id === current) onPaused(event);
        }),
        engine.addListener('onClosed', (event) => {
            if (alive && event.id === current) onClosed(event);
        }),
    ];
    const unwatch = useVoiceStore.subscribe(syncAwake);

    function applySettings(saved: VoiceSettings): void {
        if (!status) return;
        const before = status;
        const volume = present(saved.volume, 'settings', 'volume');
        status = {
            ...before,
            wake_word: present(saved.wake_word, 'settings', 'wake_word'),
            volume,
            captions: present(saved.captions, 'settings', 'captions'),
            chime: present(saved.chime, 'settings', 'chime'),
        };
        if (session) engine.setVolume(session, volume / 100);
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
        deps.readSettings()
            .then((saved) => {
                if (alive) applySettings(saved);
            })
            .catch((err: unknown) => settingsFailed('Voice settings could not be re-read', err));
    }

    function save(change: VoiceSettingsUpdate, what: string): void {
        deps.saveSettings(change)
            .then((saved) => {
                if (alive) applySettings(saved);
            })
            .catch((err: unknown) => settingsFailed(what, err));
    }

    /** From any pause: a user or standby pause unmutes; an error or a native pause opens a new session. */
    function resume(): void {
        userPaused = false;
        set({ muted: false });
        const by = get().pausedBy;
        if (get().error || !session) {
            useVoiceStore.getState().resume();
            void connect();
            return;
        }
        if (by) useVoiceStore.getState().resume();
        if (!get().pushToTalk) setMic(true);
        set({ phase: resting() });
        attend();
    }

    function retry(): void {
        const id = current;
        endSession();
        if (id) void engine.close(id);
        userPaused = false;
        set({ muted: false });
        void connect();
    }

    return {
        /** Open voice mode on its chat. The mic permission must already be granted. */
        start(): void {
            alive = true;
            userPaused = false;
            pending = [];
            useVoiceStore.getState().begin(deps.chatId);
            syncAwake();
            void connect();
        },

        close(): void {
            if (!alive) return;
            alive = false;
            const id = current;
            endSession();
            if (id) void engine.close(id);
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
            } else if (phase === 'listening' && !get().pushToTalk) {
                pause('user');
            } else if (phase === 'paused') {
                resume();
            }
        },

        /** Mute or unmute; GAIA keeps talking and working. Muted, capture stops. */
        toggleMute(): void {
            if (get().error || get().pushToTalk) return;
            if (userPaused) {
                resume();
                return;
            }
            userPaused = true;
            setMic(false);
            set({ muted: true });
            if (get().phase === 'listening') {
                useVoiceStore.getState().pause('user');
                deps.announce(t('voice.state.paused'));
            }
        },

        holdStart(): void {
            if (!get().pushToTalk || get().holding || get().error) return;
            if (get().phase === 'speaking') bargeIn();
            userPaused = false;
            setMic(true);
            deps.haptic();
            set({ muted: false, holding: true, phase: 'listening', heard: '', heardPartial: true });
        },

        holdEnd(): void {
            if (!get().holding) return;
            setMic(false);
            send({ type: 'commit' });
            deps.haptic();
            set({ holding: false, phase: 'thinking' });
        },

        resume,
        retry,

        /** Download one missing speech model, then start again. */
        async downloadModel(model: string): Promise<void> {
            if (!alive || get().downloading) return;
            set({ downloading: model, downloadError: null });
            try {
                await deps.downloadModel(model);
            } catch (err) {
                set({ downloading: null, downloadError: messageOf(err) });
                return;
            }
            set({ downloading: null });
            if (alive) retry();
        },

        setVolume(volume: number): void {
            if (session) engine.setVolume(session, volume);
            save({ volume: Math.round(volume * 100) }, 'The volume could not be saved');
        },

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
