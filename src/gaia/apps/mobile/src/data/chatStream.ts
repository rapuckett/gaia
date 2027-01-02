// Copyright(C) 2026 Advanced Micro Devices, Inc. All rights reserved.
// SPDX-License-Identifier: MIT

import { hashKey, notifyManager, useQueryClient, type QueryClient } from '@tanstack/react-query';
import { useCallback, useEffect, useMemo } from 'react';
import { AppState } from 'react-native';

import { keptAfterFailedResend, resendStart } from '@webui/utils/chatStream';
import { MAX_STREAM_RECONNECTS, RECONNECT_DELAYS_MS } from '@webui/utils/streamErrors.core';
import { STOP_GRACE_MS } from '@webui/utils/turnEnding.core';

import type { GaiaClient, Message, MessageList, StreamEvent } from '@/api/client.types';
import { RETRY_LOOK_LIMIT_MS } from '@/api/constants';
import {
    asGaiaError,
    GaiaApiError,
    GaiaConfigError,
    GaiaConsentDeclinedError,
    GaiaNetworkError,
    GaiaStreamDroppedError,
    GaiaStreamError,
    GaiaStreamStalledError,
    GaiaStreamTimeoutError,
    GaiaUnreachableError,
    isBusyRefusal,
    type GaiaError,
} from '@/api/errors';
import {
    applyEvent,
    beginTurn,
    dropUnconfirmed,
    expirePendingPrompts,
    IDLE_TURN,
    isRetrying,
    markPromptResolved,
    openTurn,
    permissionAsked,
    readTurn,
    setRetrying,
    unconfirmPrompts,
    writeTurn,
    type ChatStreamStatus,
    type ChatTurn,
    type ConfirmationRequest,
    type PermissionRequest,
    type QuestionRequest,
    useChatStreamStore,
} from '@/state/chatStreams';
import { useChatTurn } from '@/state/chatStreamSelectors';
import { isHeldForConsent } from '@/state/cloudConsentPrompt';
import { onThisSide, sameSide } from '@/state/appStorage';
import { noteUndecided, settleUndecided, undecidedOf } from '@/state/undecidedSends';
import { addUnsavedReply, dropUnsavedReplies, unsavedId, unsavedOf } from '@/state/unsavedReplies';

import { useGaiaClient } from './GaiaClientProvider';
import { clearBackendStalled, markBackendStalled, queryKeys } from './queries';

export type { ChatStreamStatus, ConfirmationRequest, PermissionRequest, QuestionRequest } from '@/state/chatStreams';

export interface ChatStreamDeps {
    client: GaiaClient;
    queryClient: QueryClient;
}

/** This phone's view of one chat's turn. Aborting it leaves the turn running on the PC. */
interface Run {
    readonly kind: 'send' | 'attach';
    readonly view: AbortController;
    /** An event arrived, so the turn exists on the PC and a stop can reach it. */
    sawEvent: boolean;
    stopRequested: boolean;
    /** Re-attaches since the live view was last whole; 0 for a run the person started. */
    reconnects: number;
    /** Picks up a turn this phone was showing; it stays on screen, running, until the PC says otherwise. */
    readonly resumed: boolean;
    /** Waits out the backoff before a re-attach. */
    retryTimer?: ReturnType<typeof setTimeout>;
    /** Ends the turn here when GAIA never confirms a stop. */
    graceTimer?: ReturnType<typeof setTimeout>;
    /** Reply or reasoning text that arrived and isn't in the store yet, as one event. */
    waitingText?: StreamEvent;
    /** Runs for `TEXT_WRITE_MS` after text was written; text arriving meanwhile waits for it. */
    textTimer?: ReturnType<typeof setTimeout>;
    /** Takes a request or question the PC didn't ask again off the screen. */
    replayTimer?: ReturnType<typeof setTimeout>;
    /** When that happens at the latest. */
    replayEnds?: number;
    /** The id GAIA saved the reply under, from the turn's `done`. */
    replyId?: number;
    /** The stream closed and the turn only waits on its transcript, so leaving the screen must not drop it. */
    ending?: boolean;
    /** Sees each event as it is applied; a re-attach carries it over. */
    readonly tap?: (event: StreamEvent) => void;
    /** Events the tap has seen across this turn's runs, and how many of this run's first events it already saw. */
    tapSeen: number;
    readonly tapSkip: number;
    /** The turn's `done` said the PC couldn't save its reply: kept on this phone as the run ends. */
    notSaved?: { readonly queryClient: QueryClient; readonly done: StreamEvent };
    /** A queued send waiting to learn whether GAIA took it. */
    queued?: QueuedSend;
    /** A sent message no event has acknowledged; the transcript decides if the run ends first. */
    unsure?: UnsureSend;
    /** A send still being put on screen: its request hasn't started. */
    preparing?: boolean;
    /** Its screen closed while the message was still on this phone; the turn is let go of once GAIA has it. */
    left?: boolean;
    /** A send that wants to hear that the person declined its cloud provider. */
    declined?: { readonly before: ChatTurn; shownId?: number; tell(): void };
    /** What asking again took off this phone's transcript; gone once GAIA answers, or a read after the turn shows what it kept. */
    aside?: Aside;
}

interface Aside {
    readonly queryClient: QueryClient;
    readonly rows: readonly Message[];
    /** The text asked in their place. */
    readonly text: string;
}

interface UnsureSend {
    readonly deps: ChatStreamDeps;
    readonly text: string;
    readonly keep: KeepUnsent;
    /** The chat's turn before this send. */
    readonly before: ChatTurn;
    /** The saved messages from before this send; null when none had been read. */
    readonly known: Set<number> | null;
    /** `known` was read just before this send. */
    readonly fresh?: boolean;
    /** When it was sent; the same as its record's. */
    readonly at: string;
    shownId?: number;
    /** The question it asks again; see `SendTurnOptions`. */
    readonly replaceFrom?: number;
    /** Why the send failed; absent when this phone only stopped following it. */
    error?: GaiaError;
    /** Its record in `undecidedSends`, kept until GAIA is known to have the message or not. */
    readonly recordId: number;
}

interface Watch {
    readonly sent: UnsureSend;
    check(messages: readonly Message[]): void;
    stop(): void;
}

/** Whether GAIA took a queued message as its own turn; one it never took was not sent. */
export type QueuedOutcome = { taken: true } | { taken: false; error: GaiaError };

interface QueuedSend {
    /** The chat's turn before this send, shown again if GAIA never takes it. */
    readonly before: ChatTurn;
    /** The sent message shown in the transcript until GAIA's copy arrives. */
    shownId?: number;
    settle?: (outcome: QueuedOutcome) => void;
    /** Leave a send GAIA never answered to the transcript, instead of calling it not taken. */
    readonly waitWhenUndecided?: boolean;
}

function settleQueued(sessionId: string, run: Run, outcome: QueuedOutcome): void {
    const { queued } = run;
    const settle = queued?.settle;
    if (!queued || !settle) return;
    queued.settle = undefined;
    // The queue keeps a message it is told was not taken.
    if (!outcome.taken) clearUnsure(sessionId, run);
    settle(outcome);
}

/** Whether GAIA has the run's message is settled. */
function clearUnsure(sessionId: string, run: Run): void {
    if (run.unsure) settleUndecided(sessionId, run.unsure.recordId);
    run.unsure = undefined;
}

/** GAIA answered that it won't take the message, or it never left the phone, so no transcript is needed to know. */
const isRefusal = (error: unknown) => (error instanceof GaiaApiError && error.status < 500) || error instanceof GaiaConsentDeclinedError;

const runs = new Map<string, Run>();
const subscribers = new Map<string, number>();
const foregroundListeners = new Map<string, { remove(): void }>();
/** Ended turns still showing their answer until the transcript holds GAIA's saved copy; each stops its wait. */
const awaitingReply = new Map<string, () => void>();
/** Sends whose run ended unacknowledged, waiting for a transcript read. */
const watches = new Map<string, Set<Watch>>();

/** Past this age the last read may miss a message sent from the PC since. */
const FRESH_READ_MS = 5_000;
/** The PC's clock may run behind the phone's, so its copy can seem older than the send. */
const SAVED_BEFORE_SEND_MS = 60_000;
/** A slow line, or a PC clock that runs ahead, makes its copy seem this much newer. */
const SAVED_AFTER_SEND_MS = 120_000;

/** Re-reads for a saved reply missing from the transcript, after each of these waits. */
const REPLY_REREAD_DELAYS_MS = [250, 500, 1000, 2000];

/** Reply and reasoning text is written to the store at most this often: a fast model sends 60 to 100 pieces a second. */
export const TEXT_WRITE_MS = 50;

/** A pause this long ends the replay after a re-attach. What was kept on screen goes if the PC hasn't asked for it again by then: the PC leaves out a request that was answered. */
export const REPLAY_ASKS_MS = 1000;
/** The longest a replay may take, from its first event: a turn that goes on sending makes no pause. */
export const REPLAY_LIMIT_MS = 10_000;

function isCurrent(sessionId: string, run: Run): boolean {
    return runs.get(sessionId) === run;
}

/** Puts the run's waiting text in the store. Comes before anything else that changes the turn, ends the run or replaces it. */
function writeWaitingText(sessionId: string, run: Run): void {
    const text = run.waitingText;
    run.waitingText = undefined;
    if (text && isCurrent(sessionId, run)) writeTurn(sessionId, applyEvent(readTurn(sessionId), text));
}

/** A piece of the reply or of its reasoning, and nothing else: the ones the PC's replay joins too (`_MERGEABLE_TYPES`). */
function isPlainText(event: StreamEvent): boolean {
    return (event.type === 'chunk' || event.type === 'thinking') && Object.keys(event).every((key) => key === 'type' || key === 'content');
}

/** Writes a plain piece at once after a pause, else together with the others of its type that arrive within `TEXT_WRITE_MS`. */
function takeText(sessionId: string, run: Run, event: StreamEvent): void {
    if (run.waitingText && run.waitingText.type !== event.type) writeWaitingText(sessionId, run);
    const turn = readTurn(sessionId);
    const next = turn.pendingPermission || turn.pendingQuestion ? applyEvent(turn, event) : turn;
    run.waitingText = run.waitingText ? { ...event, content: (run.waitingText.content ?? '') + (event.content ?? '') } : event;
    // Text that closes a prompt never waits: the prompt must not stay open.
    const closesPrompt = next.pendingPermission !== turn.pendingPermission || next.pendingQuestion !== turn.pendingQuestion;
    if (run.textTimer === undefined || closesPrompt) writeWaitingText(sessionId, run);
    if (run.textTimer === undefined) startTextTimer(sessionId, run);
}

function startTextTimer(sessionId: string, run: Run): void {
    run.textTimer = setTimeout(() => {
        run.textTimer = undefined;
        if (!run.waitingText) return;
        writeWaitingText(sessionId, run);
        startTextTimer(sessionId, run);
    }, TEXT_WRITE_MS);
}

function update(sessionId: string, run: Run, change: (turn: ChatTurn) => ChatTurn): void {
    if (!isCurrent(sessionId, run)) return;
    writeWaitingText(sessionId, run);
    writeTurn(sessionId, change(readTurn(sessionId)));
}

/** The run is over: nothing of it is left running on this phone. */
function finishRun(sessionId: string): void {
    const run = runs.get(sessionId);
    if (run) writeWaitingText(sessionId, run);
    clearTimeout(run?.textTimer);
    clearTimeout(run?.graceTimer);
    clearTimeout(run?.retryTimer);
    clearTimeout(run?.replayTimer);
    runs.delete(sessionId);
    // A queued send that ends before GAIA said whether it took it may not have gone out.
    if (!run) return;
    if (run.notSaved) keepUnsaved(sessionId, run.notSaved);
    settleQueued(sessionId, run, { taken: false, error: new GaiaStreamError('queue.errorInterrupted') });
    if (run.aside) putBackUnlessRead(sessionId, run.aside, run.sawEvent);
    if (run.unsure) watchUnsure(sessionId, run.unsure);
}

/** Takes the reply the PC couldn't save off the live turn, to stay in the chat under its question. */
function keepUnsaved(sessionId: string, { queryClient, done }: NonNullable<Run['notSaved']>): void {
    const turn = readTurn(sessionId);
    if (!turn.liveText) return;
    const shown = queryClient.getQueryData<MessageList>(queryKeys.messages(sessionId))?.messages ?? [];
    const { asked } = turn;
    const last = shown.at(-1);
    const after = asked?.after ?? Math.max(0, ...shown.map((m) => m.id).filter((id) => id !== last?.id));
    const found = asked
        ? shown.find((m) => m.role === 'user' && !m.automation && (m.id > after || m.id < 0) && m.content.trim() === asked.text)
        : last?.role === 'user'
          ? last
          : undefined;
    addUnsavedReply(sessionId, {
        id: unsavedId(),
        question: found ?? (asked ? { id: unsavedId(), session_id: sessionId, role: 'user', content: asked.text, created_at: new Date().toISOString(), rag_sources: null } : null),
        after,
        endedAt: new Date().toISOString(),
        content: turn.liveText,
        events: turn.events,
        done,
        stopState: turn.stopState,
        failed: turn.failed,
        failure: turn.failure,
        retryable: turn.retryable,
    });
}

/** Whether the PC saved the message around the time this phone sent it. A time that can't be read says no. */
function savedAroundSend(savedAt: string, sentAt: string): boolean {
    const after = Date.parse(savedAt) - Date.parse(sentAt);
    return after >= -SAVED_BEFORE_SEND_MS && after <= SAVED_AFTER_SEND_MS;
}

/** GAIA's copy of the message. `certain` is false when neither a fresh read nor its saved time tells it from the same text sent from the PC. */
export function findSaved({ known, fresh = false, at, text }: { known: ReadonlySet<number> | null; fresh?: boolean; at: string; text: string }, messages: readonly Message[]): { id: number; certain: boolean } | null {
    const copy = messages.find((m) => m.id > 0 && !m.automation && m.role === 'user' && m.content.trim() === text && !known?.has(m.id));
    return copy ? { id: copy.id, certain: known !== null && (fresh || savedAroundSend(copy.created_at, at)) } : null;
}

/** Changes this phone's copy of the chat. It is no read of it, so the time of the last one stays. */
function editShown(queryClient: QueryClient, sessionId: string, change: (list: MessageList) => MessageList): void {
    const key = queryKeys.messages(sessionId);
    queryClient.setQueryData<MessageList>(key, (list) => list && change(list), { updatedAt: queryClient.getQueryState(key)?.dataUpdatedAt });
}

/** GAIA doesn't have the message, or can't be shown to: its on-screen copy gives way to the kept one, with `reason` when given. */
function giveBack(sessionId: string, sent: UnsureSend, reason?: GaiaError): void {
    const { deps, error, shownId } = sent;
    const key = queryKeys.messages(sessionId);
    if (deps.queryClient.getQueryData<MessageList>(key)?.messages.some((m) => m.id === shownId)) {
        editShown(deps.queryClient, sessionId, (list) => ({ messages: list.messages.filter((m) => m.id !== shownId), total: list.total - 1 }));
    }
    const turn = readTurn(sessionId);
    // The kept row says why, so the chat drops this send's own error.
    if (!runs.has(sessionId) && error && (turn.error === error || turn.stopError === error)) writeTurn(sessionId, sent.before);
    // With no error at all the queue would send it again by itself.
    sent.keep(sent.text, reason ?? error ?? new GaiaStreamError('queue.errorInterrupted'), sent.replaceFrom);
}

/** Keeps the message unless the next successful transcript read holds it. */
function watchUnsure(sessionId: string, sent: UnsureSend): void {
    // It never left the phone, so no transcript has to say so.
    if (sent.error instanceof GaiaConsentDeclinedError) {
        settleUndecided(sessionId, sent.recordId);
        giveBack(sessionId, sent);
        return;
    }
    const { queryClient } = sent.deps;
    const set = watches.get(sessionId) ?? new Set<Watch>();
    watches.set(sessionId, set);
    const watch: Watch = {
        sent,
        check(messages) {
            if (!set.delete(watch)) return;
            unsubscribe();
            settleUndecided(sessionId, sent.recordId);
            const copy = findSaved(sent, messages);
            // One saved copy settles one send: an equal text sent after it still needs its own.
            if (copy?.certain) for (const other of set) other.sent.known?.add(copy.id);
            else giveBack(sessionId, sent, copy ? new GaiaStreamError('queue.errorSameText') : undefined);
        },
        stop() {
            set.delete(watch);
            unsubscribe();
        },
    };
    const unsubscribe = onTranscript(queryClient, sessionId, (list, written) => {
        if (list && !written) watch.check(list.messages);
    });
    set.add(watch);
    const { error } = sent;
    // A read right after this phone let go could run ahead of GAIA saving the message.
    if (!error) return;
    void refreshChat(queryClient, sessionId).then(() =>
        notifyManager.schedule(() => {
            if (isRefusal(error)) watch.check([]);
        }),
    );
}

function newRun(kind: Run['kind'], reconnects = 0, resumed = false, tapFrom?: Run): Run {
    return {
        kind,
        view: new AbortController(),
        sawEvent: false,
        stopRequested: false,
        reconnects,
        resumed,
        tap: tapFrom?.tap,
        tapSeen: 0,
        tapSkip: tapFrom?.tapSeen ?? 0,
        unsure: tapFrom?.unsure,
        aside: tapFrom?.aside,
        left: tapFrom?.left,
    };
}

function refreshChat(queryClient: QueryClient, sessionId: string): Promise<void> {
    void queryClient.invalidateQueries({ queryKey: queryKeys.session(sessionId) });
    void queryClient.invalidateQueries({ queryKey: queryKeys.sessions });
    return queryClient.invalidateQueries({ queryKey: queryKeys.messages(sessionId) });
}

/** The transcript holds the turn's saved reply: by its id, else as the reply after the last question. */
function holdsReply(list: MessageList | undefined, replyId: number | undefined): boolean {
    if (!list) return false;
    if (replyId !== undefined) return list.messages.some((m) => m.id === replyId);
    return list.messages.filter((m) => m.role !== 'system').at(-1)?.role === 'assistant';
}

/** Calls `landed` in the batch of each successful transcript update, with the list it brought. */
function onTranscript(
    queryClient: QueryClient,
    sessionId: string,
    /** `written` is true for a change this phone made itself, not a read from GAIA. */
    landed: (list: MessageList | undefined, written: boolean) => void,
): () => void {
    const transcript = hashKey(queryKeys.messages(sessionId));
    return queryClient.getQueryCache().subscribe((event) => {
        // Cache events arrive inside the batch that notifies the transcript's readers, so this joins it.
        if (event.type === 'updated' && event.action.type === 'success' && event.query.queryHash === transcript) {
            const list = event.query.state.data as MessageList | undefined;
            const written = !!event.action.manual;
            notifyManager.schedule(() => landed(list, written));
        }
    });
}

/**
 * Re-reads the chat, then runs `end` in the same batch as the transcript's own
 * update, so a screen never shows the finished reply twice or not at all.
 * `end` learns whether that transcript holds the reply.
 */
async function endWithTranscript(
    queryClient: QueryClient,
    sessionId: string,
    holds: (list: MessageList | undefined) => boolean,
    end: (hasReply: boolean) => void,
): Promise<void> {
    let ended = false;
    const once = (list: MessageList | undefined) => {
        if (ended) return;
        ended = true;
        unsubscribe();
        end(holds(list));
    };
    const unsubscribe = onTranscript(queryClient, sessionId, once);
    await refreshChat(queryClient, sessionId);
    // Nothing re-read it (no screen shows it) or the read failed or was cancelled.
    notifyManager.schedule(() => once(queryClient.getQueryData<MessageList>(queryKeys.messages(sessionId))));
}

function stopAwaitingReply(sessionId: string): void {
    awaitingReply.get(sessionId)?.();
}

/**
 * The turn ended but the transcript doesn't hold its saved reply yet (a read that
 * began before GAIA saved it, or one that was cancelled): its answer stays on
 * screen, the transcript is read again a few times, and the answer gives way in
 * the batch of whichever read first brings the saved copy, however late.
 */
function awaitReply(queryClient: QueryClient, sessionId: string, holds: (list: MessageList | undefined) => boolean): void {
    stopAwaitingReply(sessionId);
    let timer: ReturnType<typeof setTimeout> | undefined;
    const stop = () => {
        clearTimeout(timer);
        unsubscribe();
        if (awaitingReply.get(sessionId) === stop) awaitingReply.delete(sessionId);
    };
    const waiting = () => awaitingReply.get(sessionId) === stop;
    const unsubscribe = onTranscript(queryClient, sessionId, (list) => {
        if (!waiting() || !holds(list)) return;
        stop();
        writeTurn(sessionId, null);
    });
    awaitingReply.set(sessionId, stop);
    const reread = (attempt: number) => {
        const delay = REPLY_REREAD_DELAYS_MS[attempt];
        if (delay === undefined) return;
        timer = setTimeout(() => {
            void queryClient.refetchQueries({ queryKey: queryKeys.messages(sessionId), exact: true }).then(() => {
                if (waiting()) reread(attempt + 1);
            });
        }, delay);
    };
    reread(0);
}

/** A re-attach that brought no content and whose chat still ends on the person's message: its run died with GAIA. */
function lostRunError(queryClient: QueryClient, sessionId: string, run: Run, liveText: string): GaiaError | null {
    if (run.kind !== 'attach' || liveText) return null;
    const last = queryClient.getQueryData<MessageList>(queryKeys.messages(sessionId))?.messages.at(-1);
    // Its answer is here, only the PC couldn't save it.
    return last?.role === 'user' && !unsavedOf(sessionId).some((r) => r.question?.id === last.id) ? new GaiaStreamError('chatError.runLost') : null;
}

/** After the transcript is re-read: an idle chat with no run and no other note says the lost run's answer is gone. */
function noteLostRun(queryClient: QueryClient, sessionId: string, run: Run): void {
    if (runs.has(sessionId) || readTurn(sessionId) !== IDLE_TURN) return;
    const error = lostRunError(queryClient, sessionId, run, '');
    if (error) writeTurn(sessionId, { ...IDLE_TURN, error });
}

/** The sent message, shown in the transcript until the re-read brings GAIA's own copy; its temporary id, if shown. */
async function showSentMessage(queryClient: QueryClient, sessionId: string, content: string, id = -Date.now()): Promise<number | undefined> {
    const key = queryKeys.messages(sessionId);
    if (!queryClient.getQueryData<MessageList>(key)) return undefined;
    // A read already in flight would land on top of it.
    await queryClient.cancelQueries({ queryKey: key });
    editShown(queryClient, sessionId, (list) => ({
        messages: [
            ...list.messages,
            {
                id,
                session_id: sessionId,
                role: 'user',
                content,
                created_at: new Date().toISOString(),
                rag_sources: null,
            },
        ],
        total: list.total + 1,
    }));
    return id;
}

/**
 * Takes the question asked again, and what follows it, off this phone's transcript while the new
 * turn runs, as GAIA does. Returns them, to put back if the new turn gets no answer.
 */
async function setAsideShown(queryClient: QueryClient, sessionId: string, fromId: number): Promise<Message[]> {
    const key = queryKeys.messages(sessionId);
    if (!queryClient.getQueryData<MessageList>(key)) return [];
    await queryClient.cancelQueries({ queryKey: key });
    const aside = (queryClient.getQueryData<MessageList>(key)?.messages ?? []).filter((m) => m.id >= fromId);
    editShown(queryClient, sessionId, (list) => ({ messages: list.messages.filter((m) => m.id < fromId), total: list.total - aside.length }));
    return aside;
}

/** Shows `rows` in the transcript again, each once. Not `setQueryData`, which would clear the failed read's error. */
function putBack(queryClient: QueryClient, sessionId: string, rows: readonly Message[]): void {
    const query = queryClient.getQueryCache().find<MessageList>({ queryKey: queryKeys.messages(sessionId), exact: true });
    const list = query?.state.data;
    if (!query || !list) return;
    const shown = new Set(list.messages.map((m) => m.id));
    const missing = rows.filter((m) => !shown.has(m.id));
    // One still being sent has a temporary, negative id, and goes last.
    const isSaved = (m: Message) => m.id > 0;
    const messages = [...[...missing, ...list.messages.filter(isSaved)].sort((a, b) => a.id - b.id), ...list.messages.filter((m) => !isSaved(m))];
    query.setState({ data: { messages, total: list.total + missing.length } });
}

/** The send is over without an answer: a read of the chat shows what GAIA kept, and without one the old exchange comes back from here. */
function putBackUnlessRead(sessionId: string, { queryClient, rows, text }: Aside, taken: boolean): void {
    const key = queryKeys.messages(sessionId);
    const hash = hashKey(key);
    // As GAIA does for a try it took: that question's own earlier empty tries don't come back.
    const back = () => putBack(queryClient, sessionId, taken ? keptAfterFailedResend(rows, text) : rows);
    const stop = queryClient.getQueryCache().subscribe((event) => {
        if (event.type !== 'updated' || event.query.queryHash !== hash) return;
        const { action } = event;
        if (action.type === 'success' && !action.manual) stop();
        else if (action.type === 'error' || action.type === 'pause') {
            stop();
            notifyManager.schedule(back);
        }
    });
    // The caller starts its read right after this.
    queueMicrotask(() => {
        if (queryClient.getQueryState(key)?.fetchStatus === 'fetching') return;
        stop();
        back();
    });
}

/** GAIA never took a queued message: it leaves the transcript and the chat shows its last turn again. */
function unsendQueued(deps: ChatStreamDeps, sessionId: string, queued: Pick<QueuedSend, 'before' | 'shownId'>): void {
    const { shownId } = queued;
    if (shownId !== undefined) {
        editShown(deps.queryClient, sessionId, (list) => ({ messages: list.messages.filter((m) => m.id !== shownId), total: list.total - 1 }));
    }
    writeTurn(sessionId, queued.before);
}

function requestStop(deps: ChatStreamDeps, sessionId: string, run: Run): void {
    deps.client.cancelChat(sessionId).catch((err: unknown) => {
        if (!isCurrent(sessionId, run)) return;
        // The turn ended before the stop reached it; its closing `done` is on the way.
        if (err instanceof GaiaApiError && err.status === 404) return;
        run.stopRequested = false;
        update(sessionId, run, (turn) => ({ ...turn, status: 'streaming', error: asGaiaError(err) }));
    });
}

/** The live view dropped mid-turn: pick the turn up again after the web's backoff. */
function reconnect(deps: ChatStreamDeps, sessionId: string, old: Run): void {
    const attempt = old.reconnects + 1;
    const run = newRun('attach', attempt, false, old);
    clearTimeout(old.replayTimer);
    runs.set(sessionId, run);
    writeTurn(sessionId, { ...unconfirmPrompts(readTurn(sessionId)), reconnecting: attempt });
    const start = () => {
        if (isCurrent(sessionId, run)) void follow(deps, sessionId, run, deps.client.attachToRun(sessionId, { signal: run.view.signal }));
    };
    const delay = RECONNECT_DELAYS_MS[attempt - 1] ?? 0;
    if (delay > 0) run.retryTimer = setTimeout(start, delay);
    else start();
}

/** An event of a re-attached turn: takes what the PC didn't ask for again off the screen once its replay is over. */
function awaitReplay(sessionId: string, run: Run, event: StreamEvent): void {
    if (!readTurn(sessionId).unconfirmed) return;
    const drop = () => update(sessionId, run, dropUnconfirmed);
    // The PC never replays these (`_LIVE_ONLY_TYPES` and a command's output in run_manager.py), so the replay came before.
    if (event.type === 'speed' || event.phase === 'command_output') {
        clearTimeout(run.replayTimer);
        drop();
        return;
    }
    run.replayEnds ??= Date.now() + REPLAY_LIMIT_MS;
    // Too late for another whole pause: the one being waited for is the last.
    if (run.replayTimer !== undefined && Date.now() + REPLAY_ASKS_MS > run.replayEnds) return;
    clearTimeout(run.replayTimer);
    // In the background it could run out as the app wakes, before the PC is asked anew.
    if (AppState.currentState !== 'background') run.replayTimer = setTimeout(drop, REPLAY_ASKS_MS);
}

async function follow(deps: ChatStreamDeps, sessionId: string, run: Run, stream: AsyncIterable<StreamEvent>) {
    try {
        for await (const event of stream) {
            if (!isCurrent(sessionId, run)) return;
            if (!run.sawEvent) {
                run.sawEvent = true;
                clearUnsure(sessionId, run);
                clearBackendStalled(deps.queryClient);
                settleQueued(sessionId, run, { taken: true });
                stopAwaitingReply(sessionId);
                update(sessionId, run, openTurn);
                if (run.stopRequested) requestStop(deps, sessionId, run);
                if (run.left && !subscribers.has(sessionId)) {
                    detachTurn(sessionId);
                    return;
                }
            }
            const plainText = isPlainText(event);
            if (!plainText) writeWaitingText(sessionId, run);
            if (event.type === 'done' || event.type === 'error') expirePendingPrompts(sessionId);
            if (event.type === 'done' && typeof event.message_id === 'number') {
                run.replyId = event.message_id;
                // Only a finished answer takes the old exchange's place on the PC.
                if (!event.failed && !event.no_answer && !event.cancelled) run.aside = undefined;
            }
            if (event.type === 'done' && event.not_saved) run.notSaved = { queryClient: deps.queryClient, done: event };
            if (plainText) takeText(sessionId, run, event);
            else update(sessionId, run, (turn) => applyEvent(turn, event));
            awaitReplay(sessionId, run, event);
            // A re-attach replays the turn from its start; the tap saw those events already.
            run.tapSeen += 1;
            if (run.tapSeen > run.tapSkip) run.tap?.(event);
            // After the turn holds this ask, so the one given up on never shows again.
            if (event.type === 'permission_request' && event.confirm_id) permissionAsked(sessionId, event.confirm_id);
            if (event.type === 'permission_resolved' && event.confirm_id) markPromptResolved(sessionId, event.confirm_id, { state: 'expired' });
        }
    } catch (err) {
        if (!isCurrent(sessionId, run)) return;
        writeWaitingText(sessionId, run);
        // A re-attach that can't reach GAIA is another lost view, not yet a failed turn.
        const lostView =
            err instanceof GaiaStreamDroppedError ||
            err instanceof GaiaStreamStalledError ||
            ((run.reconnects > 0 || run.resumed) && err instanceof GaiaNetworkError);
        if (lostView && !run.stopRequested && run.reconnects < MAX_STREAM_RECONNECTS) {
            // As on the PC, a send cut off mid-stream may have reached GAIA, so it counts as taken.
            settleQueued(sessionId, run, { taken: true });
            reconnect(deps, sessionId, run);
            return;
        }
        const error =
            lostView && run.reconnects >= MAX_STREAM_RECONNECTS
                ? err instanceof GaiaNetworkError
                    ? new GaiaUnreachableError(err)
                    : new GaiaStreamError('chatError.liveViewLost', { n: MAX_STREAM_RECONNECTS + 1 }, { cause: err })
                : asGaiaError(err);
        if (err instanceof GaiaStreamTimeoutError && err.endpoint === 'send') markBackendStalled(deps.queryClient);
        if (run.unsure) run.unsure.error = error;
        if (run.queued?.waitWhenUndecided && run.unsure && !isRefusal(error)) settleQueued(sessionId, run, { taken: true });
        if (run.queued?.settle) {
            // GAIA set nothing aside for a message it didn't take. Before the queue hears of it: it compares the screen with the PC.
            if (run.aside) {
                putBack(deps.queryClient, sessionId, run.aside.rows);
                run.aside = undefined;
            }
            unsendQueued(deps, sessionId, run.queued);
            settleQueued(sessionId, run, { taken: false, error });
            finishRun(sessionId);
            return;
        }
        if (run.declined && error instanceof GaiaConsentDeclinedError) {
            // Told first: the turn going idle is what its sender ends on.
            run.declined.tell();
            // Its sender has the text now, so `keep` must not get it too.
            clearUnsure(sessionId, run);
            unsendQueued(deps, sessionId, run.declined);
            finishRun(sessionId);
            return;
        }
        expirePendingPrompts(sessionId);
        update(sessionId, run, (turn) => ({
            ...turn,
            status: 'idle',
            pendingPermission: null,
            pendingQuestion: null,
            ...(turn.status === 'stopping' ? { stopState: 'stopped' as const, stopError: error } : { error }),
        }));
        finishRun(sessionId);
        // Drops the sent message if GAIA never took it, or shows what it saved.
        void refreshChat(deps.queryClient, sessionId);
        return;
    }
    if (!isCurrent(sessionId, run)) return;
    writeWaitingText(sessionId, run);
    settleQueued(sessionId, run, { taken: true });
    // A re-attach that finds no turn means it ended while the phone was away; the transcript has its answer.
    if (!run.sawEvent && run.reconnects === 0 && !run.resumed) {
        finishRun(sessionId);
        // No turn is running, but one that ended just now may be missing from a transcript read before it.
        void deps.queryClient
            .invalidateQueries({ queryKey: queryKeys.messages(sessionId) }, { cancelRefetch: false })
            .then(() => noteLostRun(deps.queryClient, sessionId, run));
        return;
    }
    expirePendingPrompts(sessionId);
    // No turn and no event: GAIA may never have had this message, so read the chat for it.
    if (run.unsure) run.unsure.error ??= new GaiaStreamError('queue.errorInterrupted');
    run.ending = true;
    const holds = (list: MessageList | undefined) => holdsReply(list, run.replyId);
    const stopWatching = onTranscript(deps.queryClient, sessionId, (_list, written) => {
        if (!written) run.aside = undefined;
    });
    await endWithTranscript(deps.queryClient, sessionId, holds, (hasReply) => {
        if (!isCurrent(sessionId, run)) return;
        finishRun(sessionId);
        // The reply now stands in the chat itself, so nothing of it stays under it.
        if (run.notSaved) {
            const { pendingConfirmation } = readTurn(sessionId);
            writeTurn(sessionId, pendingConfirmation ? { ...IDLE_TURN, pendingConfirmation } : null);
            return;
        }
        const { error, stopState, stopError, liveText, events, failed, failure, retryable, policyAlert, pendingConfirmation } = readTurn(sessionId);
        // The stop note, a failure and a policy block outlive the turn; a stop GAIA never confirmed has no saved answer to show, so its text stays too.
        const kept = error || stopState || failed || policyAlert || pendingConfirmation;
        if (!kept && !hasReply && liveText) {
            writeTurn(sessionId, { ...IDLE_TURN, liveText, events });
            awaitReply(deps.queryClient, sessionId, holds);
            return;
        }
        writeTurn(
            sessionId,
            kept
                ? {
                      ...IDLE_TURN,
                      error,
                      stopState,
                      stopError,
                      failed,
                      failure,
                      retryable,
                      policyAlert,
                      pendingConfirmation,
                      liveText: stopState === 'unconfirmed' ? liveText : '',
                  }
                : null,
        );
        // The transcript is re-read by now; a turn left idle with no note may have lost its answer.
        noteLostRun(deps.queryClient, sessionId, run);
    });
    stopWatching();
}

export interface SendTurnOptions {
    /** `voice` asks for a reply that opens with a `<spoken>` block. */
    replyStyle?: 'voice';
    /** Sees every event of this turn, once each and at once, after the chat's own state has applied it; only reply and reasoning text may reach that state up to `TEXT_WRITE_MS` later. */
    tap?: (event: StreamEvent) => void;
    /** For a queued message: told once whether GAIA took it. One it never took leaves the chat as it was. */
    onQueuedOutcome?: (outcome: QueuedOutcome) => void;
    /** For a queued message with `keep`: one GAIA never answered counts as taken until the transcript says; then `keep` gets it back. */
    waitWhenUndecided?: boolean;
    /** Gets the text back if the turn fails and the transcript doesn't hold it. */
    keep?: KeepUnsent;
    /** Gets the text back when the person declined the cloud provider it would have gone to, in place of `keep`. */
    onDeclined?: (text: string) => void;
    /** The saved question this one asks again: it and what follows give way only to an answered turn. */
    replaceFrom?: number;
    /** The chat was just made, so nothing is saved in it and any copy of the message is this send's. */
    newChat?: boolean;
}

/** Starts a turn; false when the text is empty or a turn is already running in this chat. Once the demo has begun or ended, it tells its sender nothing more. */
export function sendTurn(deps: ChatStreamDeps, sessionId: string, text: string, options: SendTurnOptions = {}): boolean {
    const message = text.trim();
    if (!message) return false;
    const existing = runs.get(sessionId);
    // A reattach that hasn't found a running turn gives way to a new one; a resumed turn is running until the PC says it ended.
    if (existing && (existing.kind !== 'attach' || existing.sawEvent || existing.resumed)) return false;
    existing?.view.abort();
    const onDeclined = options.onDeclined && onThisSide(options.onDeclined);
    const onQueuedOutcome = options.onQueuedOutcome && onThisSide(options.onQueuedOutcome);
    const keep = options.keep && onThisSide(options.keep);
    const list = deps.queryClient.getQueryData<MessageList>(queryKeys.messages(sessionId));
    const known = list ? list.messages.filter((m) => m.id > 0).map((m) => m.id) : options.newChat ? [] : null;
    const readAt = deps.queryClient.getQueryState(queryKeys.messages(sessionId))?.dataUpdatedAt ?? 0;
    const fresh = list ? Date.now() - readAt <= FRESH_READ_MS : !!options.newChat;
    const at = new Date().toISOString();
    const recordId = keep && noteUndecided(sessionId, { text: message, known, fresh, at, ...(options.replaceFrom !== undefined && { replaceFrom: options.replaceFrom }) });
    const run: Run = {
        ...newRun('send'),
        preparing: true,
        declined: onDeclined ? { before: readTurn(sessionId), tell: () => onDeclined(message) } : undefined,
        tap: options.tap,
        queued: onQueuedOutcome ? { before: readTurn(sessionId), settle: onQueuedOutcome, waitWhenUndecided: options.waitWhenUndecided } : undefined,
        unsure: keep && recordId ? { deps, text: message, keep, before: readTurn(sessionId), known: known && new Set(known), fresh, at, recordId, replaceFrom: options.replaceFrom } : undefined,
    };
    const { unsure } = run;
    runs.set(sessionId, run);
    stopAwaitingReply(sessionId);
    writeTurn(sessionId, beginTurn(known ? { text: message, after: Math.max(0, ...known) } : undefined));
    void (async () => {
        const aside = options.replaceFrom !== undefined ? await setAsideShown(deps.queryClient, sessionId, options.replaceFrom) : [];
        if (aside.length) {
            run.aside = { queryClient: deps.queryClient, rows: aside, text: message };
            // Let go of while they were being taken off the screen.
            if (!isCurrent(sessionId, run)) putBack(deps.queryClient, sessionId, aside);
        }
        const shownId = await showSentMessage(deps.queryClient, sessionId, message, recordId);
        if (run.queued) run.queued.shownId = shownId;
        if (run.declined) run.declined.shownId = shownId;
        if (unsure) {
            unsure.shownId = shownId;
            // The question asked again comes back if this send fails; it is not this send's copy.
            for (const { id } of aside) unsure.known?.add(id);
        }
        if (!isCurrent(sessionId, run)) return;
        run.preparing = false;
        await follow(deps, sessionId, run, deps.client.sendMessage(sessionId, message, {
            signal: run.view.signal,
            replyStyle: options.replyStyle,
            ...(options.replaceFrom !== undefined ? { replaceFrom: options.replaceFrom } : {}),
        }));
    })();
    return true;
}

/** Asks GAIA to stop the chat's turn. The stream stays open until GAIA closes the turn. */
export function stopTurn(deps: ChatStreamDeps, sessionId: string): void {
    const run = runs.get(sessionId);
    const { status } = readTurn(sessionId);
    if (!run || run.stopRequested || (status !== 'connecting' && status !== 'streaming')) return;
    run.stopRequested = true;
    update(sessionId, run, (turn) => ({ ...turn, status: 'stopping' }));
    // Before its first event the turn may not exist on the PC yet; the stop goes out with that event.
    if (run.sawEvent) requestStop(deps, sessionId, run);
    run.graceTimer = setTimeout(() => closeUnconfirmed(sessionId, run), STOP_GRACE_MS);
}

/** GAIA never closed the stopped turn: end it here and say so, keeping what was seen. */
function closeUnconfirmed(sessionId: string, run: Run): void {
    if (!isCurrent(sessionId, run)) return;
    expirePendingPrompts(sessionId);
    run.view.abort();
    if (run.unsure) run.unsure.error = new GaiaStreamError('queue.errorStopped');
    settleQueued(sessionId, run, { taken: false, error: new GaiaStreamError('queue.errorStopped') });
    finishRun(sessionId);
    writeTurn(sessionId, {
        ...readTurn(sessionId),
        status: 'idle',
        pendingPermission: null,
        pendingQuestion: null,
        stopState: 'unconfirmed',
    });
    if (run.aside) void refreshChat(run.aside.queryClient, sessionId);
}

/**
 * Keeps a question that didn't go out; no error means another turn was in the way. `replaceFrom` is the question it asks again.
 * `lastSeen` is set for a Try again that waits: the chat's last message then, and it goes out only while that is still the last.
 */
export type KeepUnsent = (text: string, error?: GaiaError, replaceFrom?: number, lastSeen?: number) => void;

/**
 * Asks a question again: unless GAIA takes it, `keep` gets the text. With `replaceFrom`, that saved
 * question and everything after it stay on the PC until the new turn is answered, and come back if it isn't.
 */
export function resendTurn(deps: ChatStreamDeps, sessionId: string, text: string, keep: KeepUnsent, replaceFrom?: number): boolean {
    return startResend(deps, sessionId, text, keep, replaceFrom, (outcome) => {
        if (!outcome.taken) keep(text, outcome.error, replaceFrom);
    });
}

function startResend(deps: ChatStreamDeps, sessionId: string, text: string, keep: KeepUnsent, replaceFrom: number | undefined, onQueuedOutcome: (outcome: QueuedOutcome) => void): boolean {
    // How the exchange being replaced ended says nothing about the chat now.
    if (readTurn(sessionId).status === 'idle') writeTurn(sessionId, null);
    const started = sendTurn(deps, sessionId, text, { keep, waitWhenUndecided: true, replaceFrom, onQueuedOutcome });
    if (!started) keep(text, undefined, replaceFrom);
    return started;
}

/** As `resendTurn`, but a busy refusal is not kept: it resolves with the refusal, and the chat is as it was before. */
function resendUnlessBusy(deps: ChatStreamDeps, sessionId: string, text: string, keep: KeepUnsent, replaceFrom: number): Promise<GaiaError | null> {
    const was = readTurn(sessionId);
    return new Promise((resolve) => {
        const started = startResend(deps, sessionId, text, keep, replaceFrom, (outcome) => {
            if (!outcome.taken && isBusyRefusal(outcome.error)) {
                // In the same batch, so the failure and its Try again never leave the screen.
                writeTurn(sessionId, was);
                resolve(outcome.error);
                return;
            }
            if (!outcome.taken) keep(text, outcome.error, replaceFrom);
            resolve(null);
        });
        if (!started) resolve(null);
    });
}

/** Messages of a turn: a reminder or alert after an answer doesn't replace it. */
const inTurns = (messages: Message[]) => messages.filter((m) => !m.automation);

/** Whether GAIA holds messages after `messageId` that this phone's transcript doesn't show. */
export function hasUnseenAfter(queryClient: QueryClient, sessionId: string, saved: Message[], messageId: number): boolean {
    const shown = queryClient.getQueryData<MessageList>(queryKeys.messages(sessionId))?.messages;
    if (!shown) return false;
    const ids = new Set(shown.map((m) => m.id));
    return inTurns(saved).some((m) => m.id > messageId && !ids.has(m.id));
}

/**
 * `questionId` when a kept message may still replace that question: it is in the chat, nothing but
 * tries at it follows, and this phone shows all of that. Rejects when the chat can't be read.
 */
export async function stillReplaces(deps: ChatStreamDeps, sessionId: string, questionId: number): Promise<number | undefined> {
    const { messages } = await deps.client.getMessages(sessionId);
    const shown = new Set(deps.queryClient.getQueryData<MessageList>(queryKeys.messages(sessionId))?.messages.map((m) => m.id));
    const from = inTurns(messages).filter((m) => m.id >= questionId);
    const inPlace = from[0]?.id === questionId && from[0].role === 'user';
    const goneOn = from.slice(1).some((m) => m.role === 'user' && m.retryOf !== questionId);
    return inPlace && !goneOn && from.every((m) => shown.has(m.id)) ? questionId : undefined;
}

/** The message that started the chat's latest exchange, as GAIA saved it. */
function lastQuestion(messages: Message[]): Message | undefined {
    return [...messages].reverse().find((m) => m.role === 'user');
}

/** Whether the chat's latest exchange is an answer to `text` that came after message `lastSeen`. */
function answeredSince(messages: Message[], text: string, lastSeen: number): boolean {
    const last = inTurns(messages).at(-1);
    return !!last && last.id !== lastSeen && last.role === 'assistant' && !last.failed && lastQuestion(messages)?.content.trim() === text.trim();
}

/** Reads the chat again; once the saved answer is in it, the note that it was lost goes. */
async function showAnswer(deps: ChatStreamDeps, sessionId: string, here: () => boolean): Promise<void> {
    await refreshChat(deps.queryClient, sessionId);
    const read = deps.queryClient.getQueryState(queryKeys.messages(sessionId))?.status === 'success';
    if (here() && read && !runs.has(sessionId) && readTurn(sessionId).error) writeTurn(sessionId, null);
}

/** What a waiting Try again can do now: replace its question, wait for the turn that answers it, or nothing more. */
export type WaitingRetry = 'send' | 'running' | 'answered' | 'changed';

/** Reads whether a Try again that waited may still go out, and shows what the chat holds if not. Rejects when the PC can't tell in time. */
export function checkWaitingRetry(deps: ChatStreamDeps, sessionId: string, questionId: number, asked: { text: string; lastSeen: number }): Promise<WaitingRetry> {
    const here = sameSide();
    return withinLook(async ({ signal, inTime }) => {
        // Before the chat is read, as in `readForRetry`.
        const { session_ids: running } = await inTime(deps.client.getActiveRuns({ signal }));
        const { messages } = await inTime(deps.client.getMessages(sessionId, { signal }));
        const turns = inTurns(messages);
        const isRunning = running.includes(sessionId);
        if (turns.at(-1)?.id === asked.lastSeen && turns.some((m) => m.id === questionId)) return isRunning ? 'running' : 'send';
        if (answeredSince(messages, asked.text, asked.lastSeen)) {
            if (here()) await inTime(showAnswer(deps, sessionId, here));
            return 'answered';
        }
        if (isRunning && turns.at(-1)?.role === 'user' && turns.at(-1)?.content.trim() === asked.text.trim()) return 'running';
        if (here()) await inTime(refreshChat(deps.queryClient, sessionId));
        return 'changed';
    });
}

/** Whether this phone's transcript shows the saved question, under its id or as the copy it is still sending. */
function showsQuestion(queryClient: QueryClient, sessionId: string, question: Message): boolean {
    const shown = queryClient.getQueryData<MessageList>(queryKeys.messages(sessionId))?.messages;
    return !shown || shown.some((m) => m.id === question.id || (m.id < 0 && m.content === question.content.trim()));
}

/** Whether `question` asks what this phone shows as the chat's latest question: the same one, or another try at it. */
function asksShownQuestion(queryClient: QueryClient, sessionId: string, question: Message): boolean {
    const shown = queryClient.getQueryData<MessageList>(queryKeys.messages(sessionId))?.messages;
    if (!shown) return true;
    const last = lastQuestion(shown);
    const first = (m: Message) => m.retryOf ?? m.id;
    return !!last && last.content.trim() === question.content.trim() && (last.id < 0 || first(last) === first(question));
}

/** A turn holds the chat here. A look for one that hasn't heard from the PC does not. */
function holdsChat(sessionId: string): boolean {
    const run = runs.get(sessionId);
    return !!run && (run.kind !== 'attach' || run.sawEvent || run.resumed);
}

interface RetryLook {
    /** The look began on this side of the demo, and is still on it. */
    here: () => boolean;
    /** Aborts the reads once the look has run out of time. */
    signal: AbortSignal;
    /** Waits for a read, but no longer than the look may take. */
    inTime: <T>(read: Promise<T>) => Promise<T>;
}

/** What the PC has on a retry: the button is busy meanwhile. */
function lookForRetry(deps: ChatStreamDeps, sessionId: string, replyId: number | null, here: () => boolean): Promise<RetryAsk | null> {
    return withinLook((limits) => readForRetry(deps, sessionId, replyId, { here, ...limits }));
}

/** Runs reads that may take `RETRY_LOOK_LIMIT_MS` in all; past that it rejects as an unreachable PC. */
async function withinLook<T>(look: (limits: Omit<RetryLook, 'here'>) => Promise<T>): Promise<T> {
    const ctl = new AbortController();
    let timer: ReturnType<typeof setTimeout> | undefined;
    const late = new Promise<never>((_, reject) => {
        timer = setTimeout(() => {
            reject(new GaiaUnreachableError(new GaiaStreamTimeoutError('attach', RETRY_LOOK_LIMIT_MS)));
            ctl.abort();
        }, RETRY_LOOK_LIMIT_MS);
    });
    try {
        return await look({ signal: ctl.signal, inTime: (read) => Promise.race([read, late]) });
    } finally {
        clearTimeout(timer);
    }
}

/** The question to send again. */
interface RetryAsk {
    text: string;
    replaceFrom: number;
    /** The chat's last message when this was read. */
    lastSeen: number;
}

/**
 * What Try again can do now: the question to send, or null when the rest is done: the running
 * turn is followed, the saved answer is shown, or a message unaccounted for is back with the person.
 */
async function readForRetry(deps: ChatStreamDeps, sessionId: string, replyId: number | null, { here, signal, inTime }: RetryLook): Promise<RetryAsk | null> {
    const open = subscribers.has(sessionId);
    // Before the chat is read: a turn that ends between the two has its answer in what is read.
    const { session_ids: running } = await inTime(deps.client.getActiveRuns({ signal }));
    if (!here() || holdsChat(sessionId)) return null;
    const { messages } = await inTime(deps.client.getMessages(sessionId, { signal }));
    // A message sent while the chat was read is newer than what was read.
    if (!here() || holdsChat(sessionId)) return null;
    // A message still unaccounted for isn't the older question this would replace and ask again.
    const unsaved = [...(watches.get(sessionId) ?? [])].filter((w) => !findSaved(w.sent, messages)?.certain);
    if (unsaved.length) {
        await inTime(refreshChat(deps.queryClient, sessionId));
        for (const watch of unsaved) watch.check(messages);
        return null;
    }
    const stale = async () => {
        await inTime(refreshChat(deps.queryClient, sessionId));
        return new GaiaStreamError('chatError.resendStale');
    };
    const question = lastQuestion(messages);
    if (!question?.content.trim()) throw await stale();
    const answered = inTurns(messages).some((m) => m.role === 'assistant' && m.id > question.id);
    if (running.includes(sessionId) && !answered && asksShownQuestion(deps.queryClient, sessionId, question)) {
        // Left meanwhile: opening the chat again follows the turn.
        if (open && !subscribers.has(sessionId)) return null;
        followRunning(deps, sessionId, { text: question.content.trim(), after: Math.max(0, ...messages.filter((m) => m.id < question.id).map((m) => m.id)) });
        return null;
    }
    const shownQuestion = lastQuestion(deps.queryClient.getQueryData<MessageList>(queryKeys.messages(sessionId))?.messages ?? []);
    if (replyId === null ? answered : shownQuestion && answeredSince(messages, shownQuestion.content, replyId)) {
        await inTime(showAnswer(deps, sessionId, here));
        return null;
    }
    const lastSeen = inTurns(messages).at(-1)?.id ?? question.id;
    const current = replyId === null ? showsQuestion(deps.queryClient, sessionId, question) : lastSeen === replyId;
    if (!current) throw await stale();
    return { text: question.content, replaceFrom: resendStart(messages, question).id, lastSeen };
}

/**
 * Try again. While the PC still runs a turn for the question, follows that turn and sends nothing.
 * Otherwise asks the chat's latest question again with `replace_from`: GAIA keeps it and
 * everything after it until the new answer is in, so a refused try loses nothing;
 * `keep` gets the text if it can't go; when the PC is busy, only once a second look finds the
 * question neither running nor answered. Resolves false when nothing was sent (a turn is running,
 * a message is unaccounted for, the PC is busy, or the question already has an answer
 * GAIA saved that this screen had not shown). Sends nothing and rejects when the
 * chat has a newer exchange than the one on this screen, or the PC can't be reached.
 * `replyId` is the saved reply being retried; null when the failed reply was never saved.
 */
export async function retryLastTurn(deps: ChatStreamDeps, sessionId: string, replyId: number | null, keep: KeepUnsent): Promise<boolean> {
    if (holdsChat(sessionId) || isRetrying(sessionId)) return false;
    setRetrying(sessionId, true);
    const here = sameSide();
    try {
        const ask = await lookForRetry(deps, sessionId, replyId, here);
        if (!ask) return false;
        const refusal = await resendUnlessBusy(deps, sessionId, ask.text, keep, ask.replaceFrom);
        if (!refusal) return true;
        // Busy with a turn for this question, which is followed, or with something else, which it waits for.
        const waits = here() ? await lookForRetry(deps, sessionId, replyId, here) : null;
        if (waits && here()) keep(waits.text, refusal, waits.replaceFrom, waits.lastSeen);
        return false;
    } finally {
        if (here()) setRetrying(sessionId, false);
    }
}

/** Follows a turn the PC says is running: it shows as running at once, and a lost connection is tried again. */
function followRunning(deps: ChatStreamDeps, sessionId: string, asked: NonNullable<ChatTurn['asked']>): void {
    runs.get(sessionId)?.view.abort();
    stopAwaitingReply(sessionId);
    const run = newRun('attach', 0, true);
    runs.set(sessionId, run);
    writeTurn(sessionId, beginTurn(asked));
    void refreshChat(deps.queryClient, sessionId);
    void follow(deps, sessionId, run, deps.client.attachToRun(sessionId, { signal: run.view.signal }));
}

/** Follows the chat's running turn, if it has one; the turn shows once its replay arrives. */
export function attachTurn(deps: ChatStreamDeps, sessionId: string): void {
    if (runs.has(sessionId)) return;
    const run = newRun('attach');
    runs.set(sessionId, run);
    void follow(deps, sessionId, run, deps.client.attachToRun(sessionId, { signal: run.view.signal }));
}

/** Picks up the chat's undecided sends from an earlier launch: `keep` gets each one the next read of the chat doesn't hold. */
export function resumeUndecided(deps: ChatStreamDeps, sessionId: string, keep: KeepUnsent): void {
    const followed = new Set([runs.get(sessionId)?.unsure, ...[...(watches.get(sessionId) ?? [])].map((w) => w.sent)].map((s) => s?.recordId));
    const left = undecidedOf(sessionId).filter((s) => !followed.has(s.id));
    if (!left.length) return;
    for (const { id, text, known, fresh, at, replaceFrom } of left) {
        watchUnsure(sessionId, { deps, text, keep, before: IDLE_TURN, known: known && new Set(known), fresh, at, shownId: id, recordId: id, replaceFrom });
    }
    void deps.queryClient.invalidateQueries({ queryKey: queryKeys.messages(sessionId) }, { cancelRefetch: false });
}

/** Whether a request ended without GAIA answering it, so it is worth asking again once the PC is back. */
export function isUnanswered(error: unknown): boolean {
    return (
        error instanceof GaiaNetworkError ||
        error instanceof GaiaUnreachableError ||
        error instanceof GaiaStreamTimeoutError ||
        (error instanceof GaiaApiError && error.status >= 502 && error.status <= 504)
    );
}

/** The PC answers again: re-reads the chat, then drops the old "can't reach" note and follows any turn still running. */
export async function refreshAfterReconnect(deps: ChatStreamDeps, sessionId: string): Promise<void> {
    const key = queryKeys.messages(sessionId);
    const here = sameSide();
    await refreshChat(deps.queryClient, sessionId);
    // In the batch after the read's own, so a send it settles is settled first.
    notifyManager.schedule(() => {
        if (!here() || deps.queryClient.getQueryState(key)?.status !== 'success' || !isUnanswered(readTurn(sessionId).error) || runs.has(sessionId)) return;
        writeTurn(sessionId, null);
        attachTurn(deps, sessionId);
    });
}

/** The run's message is still on this phone, being checked or waiting on the cloud question: the PC has no turn for it. */
const isStillHere = (sessionId: string, run: Run) => run.kind === 'send' && (!!run.preparing || isHeldForConsent(sessionId));

/** Stops following the chat's turn on this phone; the turn goes on on the PC. */
export function detachTurn(sessionId: string): void {
    const run = runs.get(sessionId);
    // Its stream already closed; the turn ends on its own once the transcript is read.
    if (run?.ending) return;
    // Only this phone has the message: letting go now would drop it.
    if (run && isStillHere(sessionId, run)) {
        run.left = true;
        return;
    }
    run?.view.abort();
    finishRun(sessionId);
    // An ended turn keeps its answer until the transcript holds the saved copy.
    if (awaitingReply.has(sessionId)) return;
    const { pendingConfirmation } = readTurn(sessionId);
    writeTurn(sessionId, pendingConfirmation ? { ...IDLE_TURN, pendingConfirmation } : null);
}

/**
 * The app is back in the foreground and its connection to the chat's turn is likely gone:
 * follow the turn again. A turn this phone shows as running stays as it is until the
 * replay replaces it, or the re-attach finds it ended and the transcript takes over.
 */
function resumeTurn(deps: ChatStreamDeps, sessionId: string): void {
    const old = runs.get(sessionId);
    // Its stream already closed; the turn ends on its own once the transcript is read.
    if (old?.ending) return;
    if (old && isStillHere(sessionId, old)) return;
    if (!old || readTurn(sessionId).status === 'idle') {
        detachTurn(sessionId);
        attachTurn(deps, sessionId);
        return;
    }
    writeWaitingText(sessionId, old);
    old.view.abort();
    clearTimeout(old.textTimer);
    clearTimeout(old.retryTimer);
    clearTimeout(old.graceTimer);
    clearTimeout(old.replayTimer);
    const run: Run = { ...newRun('attach', 0, true, old), queued: old.queued };
    runs.set(sessionId, run);
    update(sessionId, run, unconfirmPrompts);
    // A stop already asked for goes out again with the replay; GAIA ignores a repeat.
    if (old.stopRequested) {
        run.stopRequested = true;
        run.graceTimer = setTimeout(() => closeUnconfirmed(sessionId, run), STOP_GRACE_MS);
    }
    void follow(deps, sessionId, run, deps.client.attachToRun(sessionId, { signal: run.view.signal }));
}

/** Lets go of every chat, as when the phone moves to another PC: nothing more of theirs is read or kept. */
export function dropAllTurns(): void {
    for (const sessionId of [...runs.keys()]) {
        const run = runs.get(sessionId)!;
        run.view.abort();
        run.unsure = undefined;
        run.aside = undefined;
        run.notSaved = undefined;
        finishRun(sessionId);
    }
    for (const set of watches.values()) for (const watch of [...set]) watch.stop();
    watches.clear();
    for (const stop of [...awaitingReply.values()]) stop();
    // A chat screen behind another route is frozen, so its own clean-up may come much later.
    for (const listener of foregroundListeners.values()) listener.remove();
    foregroundListeners.clear();
    dropUnsavedReplies();
    useChatStreamStore.setState({ turns: {}, resolved: {}, retrying: {} });
}

function subscribe(deps: ChatStreamDeps, sessionId: string): () => void {
    const first = !subscribers.has(sessionId);
    subscribers.set(sessionId, (subscribers.get(sessionId) ?? 0) + 1);
    attachTurn(deps, sessionId);
    // A phone that was backgrounded lost its connection while the turn went on, so pick it up again.
    if (first) {
        let wasBackgrounded = false;
        foregroundListeners.set(
            sessionId,
            AppState.addEventListener('change', (state) => {
                // Timers stop in the background.
                const run = runs.get(sessionId);
                if (state !== 'active' && run) writeWaitingText(sessionId, run);
                if (state === 'background') {
                    wasBackgrounded = true;
                    // A stopped app hears nothing, yet this could run out as it wakes, before it asks the PC anew.
                    clearTimeout(run?.replayTimer);
                }
                if (state !== 'active' || !wasBackgrounded) return;
                wasBackgrounded = false;
                resumeTurn(deps, sessionId);
            }),
        );
    }
    return () => {
        const left = (subscribers.get(sessionId) ?? 1) - 1;
        if (left > 0) {
            subscribers.set(sessionId, left);
            return;
        }
        subscribers.delete(sessionId);
        foregroundListeners.get(sessionId)?.remove();
        foregroundListeners.delete(sessionId);
        detachTurn(sessionId);
    };
}

export interface ChatStream {
    /** Sends a message; false when the text is empty or a turn is already running here. `keep` as in `sendTurn`. */
    send(text: string, keep?: KeepUnsent): boolean;
    /** Asks GAIA to stop the running turn. */
    stop(): void;
    /** Asks the latest question again; see `retryLastTurn`. */
    retry(replyId: number | null, keep: KeepUnsent): Promise<boolean>;
    /** Asks a question again, replacing the saved one with `replaceFrom` once answered; see `resendTurn`. */
    resend(text: string, keep: KeepUnsent, replaceFrom?: number): boolean;
    status: ChatStreamStatus;
    /** The answer so far. A finished turn's stays until the transcript holds it; a failed one's stays beside `error`. */
    liveText: string;
    /** The agent's activity in order (status, thinking, tools, plans...). */
    events: readonly StreamEvent[];
    /** Answer it with useConfirmTool. */
    pendingPermission: PermissionRequest | null;
    /** Answer it with useAnswerQuestion. */
    pendingQuestion: QuestionRequest | null;
    /** Informational: the run ended on a tool it won't run unattended; nothing to answer. */
    pendingConfirmation: ConfirmationRequest | null;
    /** Why the last send, stop or stream failed; cleared by the next send. */
    error: GaiaError | null;
    /** GAIA closed the last turn as failed, or its answer echoes a tool's error. */
    failed: boolean | undefined;
    /** The cause a failed turn named, for its fix. */
    failure: string | undefined;
    /** Whether asking again could succeed, when the PC said; absent is unknown. */
    retryable: boolean | undefined;
    /** The last tool call policy blocked in the turn. */
    policyAlert: ChatTurn['policyAlert'];
    /** How the last turn ended when the person stopped it; cleared by the next send. */
    stopState: ChatTurn['stopState'];
    /** What GAIA reported while stopping. */
    stopError: GaiaError | undefined;
    /** The live view dropped and this re-attach attempt (of `MAX_STREAM_RECONNECTS`) is under way; 0 when whole. */
    reconnecting: number;
}

/**
 * The chat's live turn. Every screen showing the chat shares one connection;
 * opening a chat whose turn is still running picks it up from its start.
 */
export function useChatStream(sessionId: string): ChatStream {
    const actions = useChatActions(sessionId);
    const turn = useChatTurn(sessionId);
    return useMemo(
        () => ({
            ...actions,
            status: turn.status,
            liveText: turn.liveText,
            events: turn.events,
            pendingPermission: turn.pendingPermission,
            pendingQuestion: turn.pendingQuestion,
            pendingConfirmation: turn.pendingConfirmation,
            error: turn.error,
            stopState: turn.stopState,
            stopError: turn.stopError,
            reconnecting: turn.reconnecting ?? 0,
            failed: turn.failed,
            failure: turn.failure,
            retryable: turn.retryable,
            policyAlert: turn.policyAlert,
        }),
        [actions, turn],
    );
}

/** Send, stop, retry and resend for the chat, and the shared connection to its turn; reads none of the turn, so a token never re-renders the caller. */
export function useChatActions(sessionId: string): Pick<ChatStream, 'send' | 'stop' | 'retry' | 'resend'> {
    const client = useGaiaClient();
    const queryClient = useQueryClient();

    useEffect(() => {
        if (!client || !sessionId) return undefined;
        return subscribe({ client, queryClient }, sessionId);
    }, [client, queryClient, sessionId]);

    const send = useCallback(
        (text: string, keep?: KeepUnsent) => {
            if (client) return sendTurn({ client, queryClient }, sessionId, text, { keep });
            writeTurn(sessionId, { ...readTurn(sessionId), error: new GaiaConfigError('mobileApp.error.noConnection') });
            return false;
        },
        [client, queryClient, sessionId],
    );

    const stop = useCallback(() => {
        if (client) stopTurn({ client, queryClient }, sessionId);
    }, [client, queryClient, sessionId]);

    const retry = useCallback(
        (replyId: number | null, keep: KeepUnsent) => {
            if (!client) return Promise.reject(new GaiaConfigError('mobileApp.error.noConnection'));
            return retryLastTurn({ client, queryClient }, sessionId, replyId, keep);
        },
        [client, queryClient, sessionId],
    );

    const resend = useCallback(
        (text: string, keep: KeepUnsent, replaceFrom?: number) => {
            if (client) return resendTurn({ client, queryClient }, sessionId, text, keep, replaceFrom);
            keep(text, new GaiaConfigError('mobileApp.error.noConnection'));
            return false;
        },
        [client, queryClient, sessionId],
    );

    return useMemo(() => ({ send, stop, retry, resend }), [send, stop, retry, resend]);
}
