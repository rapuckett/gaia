// Copyright(C) 2026 Advanced Micro Devices, Inc. All rights reserved.
// SPDX-License-Identifier: MIT

import { hashKey, notifyManager, useQueryClient, type QueryClient } from '@tanstack/react-query';
import { useCallback, useEffect, useMemo } from 'react';
import { AppState } from 'react-native';

import { MAX_STREAM_RECONNECTS, RECONNECT_DELAYS_MS } from '@webui/utils/streamErrors.core';
import { STOP_GRACE_MS } from '@webui/utils/turnEnding.core';

import type { GaiaClient, Message, MessageList, StreamEvent } from '@/api/client.types';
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
    type GaiaError,
} from '@/api/errors';
import {
    applyEvent,
    beginTurn,
    expirePendingPrompts,
    IDLE_TURN,
    openTurn,
    readTurn,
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
    /** The id GAIA saved the reply under, from the turn's `done`. */
    replyId?: number;
    /** The stream closed and the turn only waits on its transcript, so leaving the screen must not drop it. */
    ending?: boolean;
    /** Sees each event as it is applied; a re-attach carries it over. */
    readonly tap?: (event: StreamEvent) => void;
    /** Events the tap has seen across this turn's runs, and how many of this run's first events it already saw. */
    tapSeen: number;
    readonly tapSkip: number;
    /** A queued send waiting to learn whether GAIA took it. */
    queued?: QueuedSend;
    /** A sent message no event has acknowledged; the transcript decides if the run ends first. */
    unsure?: UnsureSend;
    /** A send that wants to hear that the person declined its cloud provider. */
    declined?: { readonly before: ChatTurn; shownId?: number; tell(): void };
}

interface UnsureSend {
    readonly deps: ChatStreamDeps;
    readonly text: string;
    readonly keep: KeepUnsent;
    /** The chat's turn before this send. */
    readonly before: ChatTurn;
    /** The saved messages from before this send; null when none had been read. */
    known: ReadonlySet<number> | null;
    shownId?: number;
    /** Why the send failed; absent when this phone only stopped following it. */
    error?: GaiaError;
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
}

function settleQueued(run: Run, outcome: QueuedOutcome): void {
    const { queued } = run;
    const settle = queued?.settle;
    if (!queued || !settle) return;
    queued.settle = undefined;
    // The queue keeps a message it is told was not taken.
    if (!outcome.taken) run.unsure = undefined;
    settle(outcome);
}

const runs = new Map<string, Run>();
const subscribers = new Map<string, number>();
const foregroundListeners = new Map<string, { remove(): void }>();
/** Ended turns still showing their answer until the transcript holds GAIA's saved copy; each stops its wait. */
const awaitingReply = new Map<string, () => void>();
/** Sends whose run ended unacknowledged, waiting for a transcript read. */
const watches = new Map<string, Set<Watch>>();

/** Re-reads for a saved reply missing from the transcript, after each of these waits. */
const REPLY_REREAD_DELAYS_MS = [250, 500, 1000, 2000];

function isCurrent(sessionId: string, run: Run): boolean {
    return runs.get(sessionId) === run;
}

function update(sessionId: string, run: Run, change: (turn: ChatTurn) => ChatTurn): void {
    if (isCurrent(sessionId, run)) writeTurn(sessionId, change(readTurn(sessionId)));
}

/** The run is over: nothing of it is left running on this phone. */
function finishRun(sessionId: string): void {
    const run = runs.get(sessionId);
    clearTimeout(run?.graceTimer);
    clearTimeout(run?.retryTimer);
    runs.delete(sessionId);
    // A queued send that ends before GAIA said whether it took it may not have gone out.
    if (!run) return;
    settleQueued(run, { taken: false, error: new GaiaStreamError('queue.errorInterrupted') });
    if (run.unsure) watchUnsure(sessionId, run.unsure);
}

function isSaved(sent: UnsureSend, messages: readonly Message[]): boolean {
    const saved = messages.filter((m) => m.id > 0 && !m.automation);
    const { known, text } = sent;
    const same = (m: Message | undefined) => m?.role === 'user' && m.content.trim() === text;
    return known ? saved.some((m) => !known.has(m.id) && same(m)) : same(saved.at(-1));
}

/** GAIA doesn't have the message: its on-screen copy gives way to the kept one. */
function giveBack(sessionId: string, sent: UnsureSend): void {
    const { deps, error, shownId } = sent;
    const key = queryKeys.messages(sessionId);
    if (deps.queryClient.getQueryData<MessageList>(key)?.messages.some((m) => m.id === shownId)) {
        deps.queryClient.setQueryData<MessageList>(key, (list) =>
            list && { messages: list.messages.filter((m) => m.id !== shownId), total: list.total - 1 },
        );
    }
    const turn = readTurn(sessionId);
    // The kept row says why, so the chat drops this send's own error.
    if (!runs.has(sessionId) && error && (turn.error === error || turn.stopError === error)) writeTurn(sessionId, sent.before);
    // With no error at all the queue would send it again by itself.
    sent.keep(sent.text, error ?? new GaiaStreamError('queue.errorInterrupted'));
}

/** Keeps the message unless the next successful transcript read holds it. */
function watchUnsure(sessionId: string, sent: UnsureSend): void {
    // It never left the phone, so no transcript has to say so.
    if (sent.error instanceof GaiaConsentDeclinedError) {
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
            if (!isSaved(sent, messages)) giveBack(sessionId, sent);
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
            // GAIA refused it outright, so it needs no transcript to say it wasn't taken.
            if (error instanceof GaiaApiError && error.status < 500) watch.check([]);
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
    return last?.role === 'user' ? new GaiaStreamError('chatError.runLost') : null;
}

/** After the transcript is re-read: an idle chat with no run and no other note says the lost run's answer is gone. */
function noteLostRun(queryClient: QueryClient, sessionId: string, run: Run): void {
    if (runs.has(sessionId) || readTurn(sessionId) !== IDLE_TURN) return;
    const error = lostRunError(queryClient, sessionId, run, '');
    if (error) writeTurn(sessionId, { ...IDLE_TURN, error });
}

/** The sent message, shown in the transcript until the re-read brings GAIA's own copy; its temporary id, if shown. */
async function showSentMessage(queryClient: QueryClient, sessionId: string, content: string): Promise<number | undefined> {
    const key = queryKeys.messages(sessionId);
    if (!queryClient.getQueryData<MessageList>(key)) return undefined;
    // A read already in flight would land on top of it.
    await queryClient.cancelQueries({ queryKey: key });
    const id = -Date.now();
    queryClient.setQueryData<MessageList>(key, (list) =>
        list && {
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
        },
    );
    return id;
}

/**
 * Takes the question asked again, and what follows it, off this phone's transcript while the new
 * turn runs, as GAIA does; the next read brings them back if the new turn gets no answer.
 */
async function setAsideShown(queryClient: QueryClient, sessionId: string, fromId: number): Promise<number[]> {
    const key = queryKeys.messages(sessionId);
    if (!queryClient.getQueryData<MessageList>(key)) return [];
    await queryClient.cancelQueries({ queryKey: key });
    const aside = (queryClient.getQueryData<MessageList>(key)?.messages ?? []).filter((m) => m.id >= fromId).map((m) => m.id);
    queryClient.setQueryData<MessageList>(key, (list) =>
        list && { messages: list.messages.filter((m) => m.id < fromId), total: list.total - aside.length },
    );
    return aside;
}

/** GAIA never took a queued message: it leaves the transcript and the chat shows its last turn again. */
function unsendQueued(deps: ChatStreamDeps, sessionId: string, queued: Pick<QueuedSend, 'before' | 'shownId'>): void {
    const { shownId } = queued;
    if (shownId !== undefined) {
        deps.queryClient.setQueryData<MessageList>(queryKeys.messages(sessionId), (list) =>
            list && { messages: list.messages.filter((m) => m.id !== shownId), total: list.total - 1 },
        );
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
    runs.set(sessionId, run);
    writeTurn(sessionId, { ...readTurn(sessionId), reconnecting: attempt });
    const start = () => {
        if (isCurrent(sessionId, run)) void follow(deps, sessionId, run, deps.client.attachToRun(sessionId, { signal: run.view.signal }));
    };
    const delay = RECONNECT_DELAYS_MS[attempt - 1] ?? 0;
    if (delay > 0) run.retryTimer = setTimeout(start, delay);
    else start();
}

async function follow(deps: ChatStreamDeps, sessionId: string, run: Run, stream: AsyncIterable<StreamEvent>) {
    try {
        for await (const event of stream) {
            if (!isCurrent(sessionId, run)) return;
            if (!run.sawEvent) {
                run.sawEvent = true;
                run.unsure = undefined;
                clearBackendStalled(deps.queryClient);
                settleQueued(run, { taken: true });
                stopAwaitingReply(sessionId);
                update(sessionId, run, openTurn);
                if (run.stopRequested) requestStop(deps, sessionId, run);
            }
            if (event.type === 'done' || event.type === 'error') expirePendingPrompts(sessionId);
            if (event.type === 'done' && typeof event.message_id === 'number') run.replyId = event.message_id;
            update(sessionId, run, (turn) => applyEvent(turn, event));
            // A re-attach replays the turn from its start; the tap saw those events already.
            run.tapSeen += 1;
            if (run.tapSeen > run.tapSkip) run.tap?.(event);
        }
    } catch (err) {
        if (!isCurrent(sessionId, run)) return;
        // A re-attach that can't reach GAIA is another lost view, not yet a failed turn.
        const lostView =
            err instanceof GaiaStreamDroppedError ||
            err instanceof GaiaStreamStalledError ||
            ((run.reconnects > 0 || run.resumed) && err instanceof GaiaNetworkError);
        if (lostView && !run.stopRequested && run.reconnects < MAX_STREAM_RECONNECTS) {
            // As on the PC, a send cut off mid-stream may have reached GAIA, so it counts as taken.
            settleQueued(run, { taken: true });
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
        if (run.queued?.settle) {
            unsendQueued(deps, sessionId, run.queued);
            settleQueued(run, { taken: false, error });
            finishRun(sessionId);
            // What a declined question set aside is still on the PC.
            if (error instanceof GaiaConsentDeclinedError) void refreshChat(deps.queryClient, sessionId);
            return;
        }
        if (run.declined && error instanceof GaiaConsentDeclinedError) {
            // Told first: the turn going idle is what its sender ends on.
            run.declined.tell();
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
    settleQueued(run, { taken: true });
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
    await endWithTranscript(deps.queryClient, sessionId, holds, (hasReply) => {
        if (!isCurrent(sessionId, run)) return;
        finishRun(sessionId);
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
}

export interface SendTurnOptions {
    /** `voice` asks for a reply that opens with a `<spoken>` block. */
    replyStyle?: 'voice';
    /** Sees every event of this turn, once each, after the chat's own state has applied it. */
    tap?: (event: StreamEvent) => void;
    /** For a queued message: told once whether GAIA took it. One it never took leaves the chat as it was. */
    onQueuedOutcome?: (outcome: QueuedOutcome) => void;
    /** Gets the text back if the turn fails and the transcript doesn't hold it. */
    keep?: KeepUnsent;
    /** Gets the text back when the person declined the cloud provider it would have gone to; for a send without `keep`. */
    onDeclined?: (text: string) => void;
    /** The saved question this one asks again: it and what follows give way only to an answered turn. */
    replaceFrom?: number;
}

/** Starts a turn; false when the text is empty or a turn is already running in this chat. */
export function sendTurn(deps: ChatStreamDeps, sessionId: string, text: string, options: SendTurnOptions = {}): boolean {
    const message = text.trim();
    if (!message) return false;
    const existing = runs.get(sessionId);
    // A reattach that hasn't found a running turn gives way to a new one; a resumed turn is running until the PC says it ended.
    if (existing && (existing.kind !== 'attach' || existing.sawEvent || existing.resumed)) return false;
    existing?.view.abort();
    const { onDeclined } = options;
    const run: Run = {
        ...newRun('send'),
        declined: onDeclined ? { before: readTurn(sessionId), tell: () => onDeclined(message) } : undefined,
        tap: options.tap,
        queued: options.onQueuedOutcome ? { before: readTurn(sessionId), settle: options.onQueuedOutcome } : undefined,
        unsure: options.keep ? { deps, text: message, keep: options.keep, before: readTurn(sessionId), known: null } : undefined,
    };
    const { unsure } = run;
    runs.set(sessionId, run);
    stopAwaitingReply(sessionId);
    writeTurn(sessionId, beginTurn());
    void (async () => {
        const aside = options.replaceFrom !== undefined ? await setAsideShown(deps.queryClient, sessionId, options.replaceFrom) : [];
        const shownId = await showSentMessage(deps.queryClient, sessionId, message);
        if (run.queued) run.queued.shownId = shownId;
        if (run.declined) run.declined.shownId = shownId;
        if (unsure) {
            const list = deps.queryClient.getQueryData<MessageList>(queryKeys.messages(sessionId));
            unsure.shownId = shownId;
            // The question asked again comes back if this send fails; it is not this send's copy.
            unsure.known = list ? new Set([...list.messages.filter((m) => m.id > 0).map((m) => m.id), ...aside]) : null;
        }
        if (!isCurrent(sessionId, run)) return;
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
    settleQueued(run, { taken: false, error: new GaiaStreamError('queue.errorStopped') });
    finishRun(sessionId);
    writeTurn(sessionId, {
        ...readTurn(sessionId),
        status: 'idle',
        pendingPermission: null,
        pendingQuestion: null,
        stopState: 'unconfirmed',
    });
}

/** Keeps a question that didn't go out; no error means another turn was in the way. */
export type KeepUnsent = (text: string, error?: GaiaError) => void;

/**
 * Asks a question again: unless GAIA takes it, `keep` gets the text. With `replaceFrom`, that saved
 * question and everything after it stay on the PC until the new turn is answered, and come back if it isn't.
 */
export function resendTurn(deps: ChatStreamDeps, sessionId: string, text: string, keep: KeepUnsent, replaceFrom?: number): boolean {
    // How the exchange being replaced ended says nothing about the chat now.
    if (readTurn(sessionId).status === 'idle') writeTurn(sessionId, null);
    const started = sendTurn(deps, sessionId, text, {
        keep,
        replaceFrom,
        onQueuedOutcome: (outcome) => {
            if (!outcome.taken) keep(text, outcome.error);
        },
    });
    if (!started) keep(text);
    return started;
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

/** The message that started the chat's latest exchange, as GAIA saved it. */
function lastQuestion(messages: Message[]): Message | undefined {
    return [...messages].reverse().find((m) => m.role === 'user');
}

/** Whether this phone's transcript shows the saved question, under its id or as the copy it is still sending. */
function showsQuestion(queryClient: QueryClient, sessionId: string, question: Message): boolean {
    const shown = queryClient.getQueryData<MessageList>(queryKeys.messages(sessionId))?.messages;
    return !shown || shown.some((m) => m.id === question.id || (m.id < 0 && m.content === question.content.trim()));
}

/** Chats with a retry between its read and its send, so a second tap can't ask twice. */
const retrying = new Set<string>();

/**
 * Asks the chat's latest question again with `replace_from`: GAIA keeps it and
 * everything after it until the new answer is in, so a refused try loses nothing;
 * `keep` gets the text if it can't go. Resolves false when nothing was sent (a turn
 * is running, a message is unaccounted for, or the question already has an answer
 * GAIA saved that this screen had not shown). Sends nothing and rejects when the
 * chat has a newer exchange than the one on this screen.
 * `replyId` is the saved reply being retried; null when the failed reply was never saved.
 */
export async function retryLastTurn(deps: ChatStreamDeps, sessionId: string, replyId: number | null, keep: KeepUnsent): Promise<boolean> {
    if (runs.has(sessionId) || retrying.has(sessionId)) return false;
    retrying.add(sessionId);
    try {
        const { messages } = await deps.client.getMessages(sessionId);
        // A message sent while the chat was read is newer than what was read.
        if (runs.has(sessionId)) return false;
        // A message still unaccounted for isn't the older question this would replace and ask again.
        const unsaved = [...(watches.get(sessionId) ?? [])].filter((w) => !isSaved(w.sent, messages));
        if (unsaved.length) {
            await refreshChat(deps.queryClient, sessionId);
            for (const watch of unsaved) watch.check(messages);
            return false;
        }
        const question = lastQuestion(messages);
        if (!question?.content.trim()) return false;
        const answered = messages.some((m) => m.role === 'assistant' && m.id > question.id);
        if (answered && replyId === null) {
            await refreshChat(deps.queryClient, sessionId);
            return false;
        }
        const current = replyId === null ? showsQuestion(deps.queryClient, sessionId, question) : inTurns(messages).at(-1)?.id === replyId;
        if (!current) {
            await refreshChat(deps.queryClient, sessionId);
            throw new GaiaStreamError('chatError.resendStale');
        }
        return resendTurn(deps, sessionId, question.content, keep, question.id);
    } finally {
        retrying.delete(sessionId);
    }
}

/** Follows the chat's running turn, if it has one; the turn shows once its replay arrives. */
export function attachTurn(deps: ChatStreamDeps, sessionId: string): void {
    if (runs.has(sessionId)) return;
    const run = newRun('attach');
    runs.set(sessionId, run);
    void follow(deps, sessionId, run, deps.client.attachToRun(sessionId, { signal: run.view.signal }));
}

/** Stops following the chat's turn on this phone; the turn goes on on the PC. */
export function detachTurn(sessionId: string): void {
    const run = runs.get(sessionId);
    // Its stream already closed; the turn ends on its own once the transcript is read.
    if (run?.ending) return;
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
    // Still on this phone, waiting on the cloud question: there is no turn on the PC to follow.
    if (old?.kind === 'send' && isHeldForConsent(sessionId)) return;
    if (!old || readTurn(sessionId).status === 'idle') {
        detachTurn(sessionId);
        attachTurn(deps, sessionId);
        return;
    }
    old.view.abort();
    clearTimeout(old.retryTimer);
    clearTimeout(old.graceTimer);
    const run: Run = { ...newRun('attach', 0, true, old), queued: old.queued };
    runs.set(sessionId, run);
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
        finishRun(sessionId);
    }
    for (const set of watches.values()) for (const watch of [...set]) watch.stop();
    watches.clear();
    for (const stop of [...awaitingReply.values()]) stop();
    // A chat screen behind another route is frozen, so its own clean-up may come much later.
    for (const listener of foregroundListeners.values()) listener.remove();
    foregroundListeners.clear();
    useChatStreamStore.setState({ turns: {}, resolved: {} });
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
                if (state === 'background') wasBackgrounded = true;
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
