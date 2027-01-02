// Copyright(C) 2026 Advanced Micro Devices, Inc. All rights reserved.
// SPDX-License-Identifier: MIT

import { useQueryClient } from '@tanstack/react-query';
import { useCallback, useEffect, useRef } from 'react';
import { create } from 'zustand';

import {
    enqueue,
    failDelivered,
    item as newItem,
    needsOutcome,
    nextToSend,
    notStarted,
    promote,
    QUEUE_BUSY_WAIT_MS,
    reconcile,
    remove,
    returned,
    steerRefused,
    taken,
    type QueuedMessage,
} from '@webui/utils/messageQueue';

import type { GaiaClient, StreamEvent } from '@/api/client.types';
import { GaiaApiError, GaiaConfigError, GaiaConsentDeclinedError, GaiaError, GaiaStreamError, isBusyRefusal } from '@/api/errors';
import type { MessageKey, Params } from '@webui/i18n/registry';
import { folderRefusalKey } from '@/features/files/folderRefusal';
import { checkWaitingRetry, sendTurn, stillReplaces, useGaiaClient, type KeepUnsent, type WaitingRetry } from '@/data';
import { onThisSide, sameSide } from '@/state/appStorage';
import { dropChatAttached } from '@/state/attachments';
import { undecidedOf } from '@/state/undecidedSends';

/** Where text typed before its chat exists waits. */
export const NEW_CHAT = '';

/** A failed send as plain data: the catalog key and params (and the PC's status and reason), so the row is translated when it is drawn. */
export interface QueueFailure {
    messageKey: MessageKey;
    params: Params;
    status?: number;
    detail?: string;
}

/** `kept`: brought back from an earlier launch, so it goes out only when the person asks. `replaceFrom`: the saved question it asks again. `handed`: its new chat keeps it as undecided now. `lastSeen`: a waiting Try again, which goes out by itself only while this is the chat's last message. */
export type HeldMessage = QueuedMessage & { failure?: QueueFailure; kept?: boolean; replaceFrom?: number; handed?: boolean; lastSeen?: number };

const NONE: HeldMessage[] = [];
const DECLINED_KEY = new GaiaConsentDeclinedError('chat').messageKey;

/** Our own errors keep their key and params; any other error is just its message, shown as the detail. */
export function failureOf(err: unknown): { error: string; failure?: QueueFailure } {
    const refusal = folderRefusalKey(err);
    if (refusal) return { error: '', failure: { messageKey: refusal, params: {}, detail: (err as GaiaApiError).detail || undefined } };
    if (err instanceof GaiaApiError) {
        return { error: err.detail, failure: { messageKey: err.messageKey, params: err.params, status: err.status, detail: err.detail } };
    }
    if (err instanceof GaiaError) return { error: '', failure: { messageKey: err.messageKey, params: err.params } };
    return { error: err instanceof Error ? err.message : String(err) };
}

function markFailure(items: HeldMessage[], id: number, failure: QueueFailure | undefined): HeldMessage[] {
    return failure ? items.map((m) => (m.id === id && m.state === 'failed' ? { ...m, failure } : m)) : items;
}

interface QueueState {
    byChat: Readonly<Record<string, HeldMessage[]>>;
    /** What is typed in a chat's box; Stop appends the queued texts to it. */
    drafts: Readonly<Record<string, string>>;
    /** Chats whose Stop is returning their queue to the box instead of sending it. */
    returning?: readonly string[];
    /** Chats whose queued message found them busy, waiting a moment before trying again. */
    busy?: readonly string[];
    /** Chats whose spoken message came back to the box because its cloud provider was declined, until the box is edited or sent. */
    notSent?: readonly string[];
}

export const useComposerQueueStore = create<QueueState>(() => ({ byChat: {}, drafts: {}, returning: [], busy: [], notSent: [] }));

const withoutNotSent = (state: QueueState, chat: string) => (state.notSent ?? []).filter((id) => id !== chat);

/** What was said went to no one because its cloud provider was declined: it goes in the box. Those waiting behind it would only ask again, so they wait for the person. */
export function returnToDraft(chat: string, text: string): void {
    const why = failureOf(new GaiaConsentDeclinedError('chat'));
    useComposerQueueStore.setState((state) => {
        const items = state.byChat[chat] ?? NONE;
        return {
            drafts: { ...state.drafts, [chat]: draftWithEdited(text, state.drafts[chat] ?? '') },
            byChat: { ...state.byChat, [chat]: items.map((m) => (m.state === 'queued' ? { ...m, ...why, state: 'failed' } : m)) },
            notSent: [...withoutNotSent(state, chat), chat],
        };
    });
}

const isBusy = (chat: string) => (useComposerQueueStore.getState().busy ?? []).includes(chat);

function setBusy(chat: string, on: boolean): void {
    useComposerQueueStore.setState((state) => {
        const rest = (state.busy ?? []).filter((id) => id !== chat);
        return { busy: on ? [...rest, chat] : rest };
    });
}

/** The chat refused a queued message as busy: it waits in line and is tried again shortly, as on the PC. */
function holdBusy(chat: string): void {
    setBusy(chat, true);
    setTimeout(onThisSide(() => setBusy(chat, false)), QUEUE_BUSY_WAIT_MS);
}

/** Not sent because the person declined its cloud provider, in this launch. */
export const wasDeclined = (m: HeldMessage) => m.state === 'failed' && !m.kept && m.failure?.messageKey === DECLINED_KEY;

const isChatGone = (err: unknown) => err instanceof GaiaApiError && err.status === 404;

export const isReturning = (chat: string) => (useComposerQueueStore.getState().returning ?? []).includes(chat);

/** Records that Stop is returning the chat's queue to the box; false when that could not be saved. */
export function setReturning(chat: string, on: boolean): boolean {
    try {
        useComposerQueueStore.setState((state) => {
            const rest = (state.returning ?? []).filter((id) => id !== chat);
            return { returning: on ? [...rest, chat] : rest };
        });
        return true;
    } catch (e) {
        console.error('Could not record that Stop is returning the queue to the draft', e);
        return false;
    }
}

function change(chat: string, edit: (items: HeldMessage[]) => HeldMessage[]): void {
    const next = (items: HeldMessage[]) => edit(items).map((m): HeldMessage => (m.kept && m.state === 'queued' ? { id: m.id, text: m.text, state: 'failed', replaceFrom: m.replaceFrom } : m));
    useComposerQueueStore.setState((state) => ({ byChat: { ...state.byChat, [chat]: next(state.byChat[chat] ?? NONE) } }));
}

const itemsOf = (chat: string) => useComposerQueueStore.getState().byChat[chat] ?? NONE;

/** Messages, in every chat, that go out by themselves; one shown as Not sent waits for the person instead. */
export const waitingCount = (byChat: QueueState['byChat']) => Object.values(byChat).flat().filter((m) => m.state === 'queued').length;

/** GAIA no longer has this chat (deleted), so its queue can never be sent: dropped, as the PC does. */
function dropGone(chat: string): void {
    console.warn(`Chat ${chat} no longer exists; dropping its queued messages`);
    dropChatAttached(chat);
    change(chat, () => []);
    setReturning(chat, false);
}

/** Before the first message that needs the person, so a new one is not stuck behind it. */
function aheadOfFailed(items: HeldMessage[], added: HeldMessage): HeldMessage[] {
    const at = items.findIndex((m) => m.state === 'failed');
    return at < 0 ? [...items, added] : [...items.slice(0, at), added, ...items.slice(at)];
}

/** Why the messages behind a new chat's first one stay when that one fails. */
const FIRST_NOT_SENT: MessageKey = 'newChat.firstNotSent';
const heldBack = (m: HeldMessage) => m.state === 'failed' && !m.kept && m.failure?.messageKey === FIRST_NOT_SENT;

/** Send again: the message, and those that only failed because it did, go back in line. */
function sentAgain(items: HeldMessage[], id: number): HeldMessage[] {
    const at = items.findIndex((m) => m.id === id && m.state === 'failed');
    if (at < 0) return items;
    const again = items.filter((m, i) => i === at || (i > at && heldBack(m)));
    // Ahead of any failed one before it, which would hold it back.
    const first = items.findIndex((m) => m.state === 'failed');
    const waiting = again.map((m): HeldMessage => ({ id: m.id, text: m.text, state: 'queued', at: m.at, replaceFrom: m.replaceFrom }));
    return [...items.slice(0, first), ...waiting, ...items.slice(first).filter((m) => !again.includes(m))];
}

/** A new chat's first waiting message, on its way out: the others stay in line until it is settled. */
export interface WaitingFirst {
    text: string;
    /** The chat holds it as undecided from here, so quitting must not bring it back in both places. */
    handedOver(): void;
    sent(): void;
    /** Nothing went out: every waiting message stays, in order, with its reason. */
    failed(err: unknown): void;
}

export function takeFirst(): WaitingFirst | undefined {
    const first = nextToSend(itemsOf(NEW_CHAT));
    if (!first) return undefined;
    const { id, text } = first;
    const here = sameSide();
    const settle = (edit: (items: HeldMessage[]) => HeldMessage[]) => {
        if (here()) change(NEW_CHAT, edit);
    };
    change(NEW_CHAT, (items) => promote(items, id, 'queued', 'starting'));
    return {
        text,
        handedOver: () => settle((items) => items.map((m) => (m.id === id ? { ...m, handed: true } : m))),
        sent: () => settle((items) => remove(items, id)),
        failed: (err) => {
            const { error, failure } = failureOf(err);
            settle((items) =>
                markFailure(notStarted(items, id, error), id, failure).map((m) => (m.state === 'queued' ? { ...m, state: 'failed', error: '', failure: { messageKey: FIRST_NOT_SENT, params: {} } } : m)),
            );
        },
    };
}

/** Text typed before a new chat existed belongs to it once it does. */
export function adoptWaiting(sessionId: string): void {
    const early = itemsOf(NEW_CHAT);
    if (!early.length) return;
    change(NEW_CHAT, () => []);
    change(sessionId, (items) => [...items, ...early]);
}

/** Before anything still waiting: it was sent first, and holds the rest back until the person decides. */
function aheadOfWaiting(items: HeldMessage[], unsent: HeldMessage): HeldMessage[] {
    const at = items.findIndex((m) => m.state !== 'failed');
    return at < 0 ? [...items, unsent] : [...items.slice(0, at), unsent, ...items.slice(at)];
}

/** Shows a message from an earlier launch, which GAIA is known not to have, as Not sent. */
export function queueNotSent(chat: string, text: string, replaceFrom?: number): void {
    change(chat, (items) => aheadOfWaiting(items, { ...newItem(text, 'failed'), error: '', replaceFrom }));
}

const isWaitingRetry = (m: HeldMessage) => m.state === 'queued' && m.lastSeen !== undefined;

/** Keeps a question that left the chat to be asked again but didn't go out: next in line, or shown as Not sent with its reason. A Try again (`lastSeen`) waits once, before what was typed after it. */
export function queueUnsent(chat: string, text: string, err?: GaiaError, replaceFrom?: number, lastSeen?: number): void {
    const waits = err === undefined || isBusyRefusal(err);
    const { error, failure } = failureOf(err);
    change(chat, (items) => {
        if (!waits) return aheadOfWaiting(items, { ...newItem(text, 'failed'), error, replaceFrom, ...(failure && { failure }) });
        if (lastSeen === undefined) return [...items, { ...newItem(text, 'queued'), replaceFrom }];
        if (items.some(isWaitingRetry)) return items.map((m) => (isWaitingRetry(m) ? { ...m, text, replaceFrom, lastSeen } : m));
        return aheadOfWaiting(items, { ...newItem(text, 'queued'), replaceFrom, lastSeen });
    });
    if (err !== undefined && waits) holdBusy(chat);
}

/** Try again: once `retry` has sent the question, a copy of it that still waits in line goes. */
export async function tryAgainOnce(chat: string, retry: (keep: KeepUnsent) => Promise<boolean>): Promise<boolean> {
    const here = sameSide();
    const sent = await retry((text, error, replaceFrom, lastSeen) => queueUnsent(chat, text, error, replaceFrom, lastSeen));
    if (sent && here() && itemsOf(chat).some(isWaitingRetry)) change(chat, (items) => items.filter((m) => !isWaitingRetry(m)));
    return sent;
}

export type SendHeld = (sessionId: string, text: string, replaceFrom?: number) => Promise<boolean | void>;
/** The question a held message asks again, if sending it now may still replace it; for a waiting Try again (`asked`), also why it can't go. Rejects when the chat can't be read. */
export type StillReplaces = (sessionId: string, questionId: number, asked?: { text: string; lastSeen: number }) => Promise<number | undefined | Exclude<WaitingRetry, 'send'>>;

/** Chats read before a held message goes out, so a second flush can't send it too. */
const checking = new Set<string>();

function readyToSend(chat: string): HeldMessage | undefined {
    if (checking.has(chat) || isReturning(chat) || isBusy(chat) || undecidedOf(chat).length) return undefined;
    return nextToSend(itemsOf(chat));
}

/**
 * Sends the chat's held messages in order. A message that can't go (a turn is
 * already running) waits in line; one whose send failed stays `failed`, and
 * holds back the rest so order is kept. It ends, changing nothing, once the demo has begun or ended.
 */
export async function flushHeld(sessionId: string, send: SendHeld, stillReplaces: StillReplaces): Promise<void> {
    const here = sameSide();
    for (let next = readyToSend(sessionId); next; next = readyToSend(sessionId)) {
        const { id, text, lastSeen } = next;
        let replaceFrom: number | undefined;
        let unread: unknown;
        if (next.replaceFrom !== undefined) {
            let standing: Awaited<ReturnType<StillReplaces>>;
            checking.add(sessionId);
            try {
                standing = await stillReplaces(sessionId, next.replaceFrom, lastSeen === undefined ? undefined : { text, lastSeen });
            } catch (err) {
                unread = err;
            } finally {
                checking.delete(sessionId);
            }
            if (!here()) return;
            // Taken out of the line, or the chat got busy, while it was read.
            if (readyToSend(sessionId)?.id !== id) continue;
            if (standing === 'running') {
                holdBusy(sessionId);
                return;
            }
            if (standing === 'answered') {
                change(sessionId, (items) => remove(items, id));
                continue;
            }
            if (standing === 'changed') {
                const why = failureOf(new GaiaStreamError('chatError.resendStale'));
                change(sessionId, (items) => items.map((m) => (m.id === id ? { ...m, ...why, state: 'failed' } : m)));
                return;
            }
            replaceFrom = standing;
        }
        change(sessionId, (items) => promote(items, id, 'queued', 'starting'));
        try {
            if (unread) throw unread;
            const sent = await (replaceFrom === undefined ? send(sessionId, text) : send(sessionId, text, replaceFrom));
            if (!here()) return;
            if (sent === false) {
                change(sessionId, (items) => notStarted(items, id));
                return;
            }
        } catch (err) {
            if (!here()) return;
            if (isBusyRefusal(err)) {
                change(sessionId, (items) => notStarted(items, id));
                holdBusy(sessionId);
                return;
            }
            // With `replaceFrom` a 404 can mean only that question is gone; the next try reads the chat and knows.
            if (isChatGone(err) && replaceFrom === undefined) {
                dropGone(sessionId);
                return;
            }
            const { error, failure } = failureOf(err);
            change(sessionId, (items) => markFailure(notStarted(items, id, error), id, failure));
            return;
        }
        change(sessionId, (items) => remove(items, id));
    }
}

/**
 * Settles messages offered to the finished reply against GAIA's record of it,
 * so none is dropped or sent twice. While a reply still runs, they wait.
 */
export async function settleOffered(client: GaiaClient, sessionId: string): Promise<void> {
    if (!needsOutcome(itemsOf(sessionId))) return;
    const here = sameSide();
    try {
        const outcome = await client.getFollowUpOutcome(sessionId);
        if (!here()) return;
        change(sessionId, (items) => reconcile(items, outcome));
    } catch (err) {
        if (!here() || (err instanceof GaiaApiError && err.status === 409)) return;
        if (isChatGone(err)) {
            dropGone(sessionId);
            return;
        }
        const { error, failure } = failureOf(err);
        change(sessionId, (items) => {
            const delivered = new Set(items.filter((m) => m.state === 'delivered').map((m) => m.id));
            return failDelivered(items, error).map((m) => (delivered.has(m.id) ? { ...m, failure } : m));
        });
    }
}

const restoring = new Set<string>();
const unsettledSince = new Map<string, number>();

export const forgetUnsettled = () => unsettledSince.clear();

/** How long a stopped chat waits to learn what its reply did with an offered message before showing it as Not sent. */
export const RESTORE_SETTLE_MS = 15_000;

/**
 * After Stop, hands the chat's unsent messages back to its box once the reply is over.
 * Waits while a send or an unsettled message is open; `failed` keeps the queue and sends nothing.
 */
export async function restoreStopped(client: GaiaClient | null, sessionId: string): Promise<'waiting' | 'done' | 'failed'> {
    if (restoring.has(sessionId)) return 'waiting';
    restoring.add(sessionId);
    const here = sameSide();
    try {
        if (itemsOf(sessionId).some((m) => m.state === 'sending' || m.state === 'starting')) return 'waiting';
        if (needsOutcome(itemsOf(sessionId))) {
            if (client) await settleOffered(client, sessionId);
            if (!here()) return 'done';
            if (needsOutcome(itemsOf(sessionId))) {
                const since = unsettledSince.get(sessionId) ?? Date.now();
                unsettledSince.set(sessionId, since);
                if (Date.now() - since < RESTORE_SETTLE_MS) return 'waiting';
                change(sessionId, (items) => reconcile(items, { returned: [], taken: [] }));
            }
        }
        unsettledSince.delete(sessionId);
        const texts = itemsOf(sessionId).filter((m) => m.state === 'queued').map((m) => m.text);
        try {
            if (texts.length) {
                useComposerQueueStore.setState((state) => {
                    const draft = [(state.drafts[sessionId] ?? '').trim(), ...texts].filter(Boolean).join('\n\n');
                    return {
                        drafts: { ...state.drafts, [sessionId]: draft },
                        byChat: { ...state.byChat, [sessionId]: (state.byChat[sessionId] ?? NONE).filter((m) => m.state !== 'queued') },
                    };
                });
            }
        } catch (e) {
            console.error('Could not return the stopped queue to the draft', e);
            return 'failed';
        }
        setReturning(sessionId, false);
        return 'done';
    } finally {
        restoring.delete(sessionId);
    }
}

/** Folds what the running reply says about messages offered to it into the chat's queue. */
export function applyFollowUpEvent(sessionId: string, event: StreamEvent): void {
    if (event.type === 'followup_taken' && event.text) {
        const text = event.text;
        change(sessionId, (items) => taken(items, text));
    }
    if (event.type === 'followup_returned' && event.texts) {
        const texts = event.texts;
        change(sessionId, (items) => returned(items, texts));
    }
}

export interface ComposerQueue {
    held: HeldMessage[];
    /** Keeps text typed while the chat is being created or a reply runs. */
    hold(text: string): void;
    /** Keeps text typed while GAIA starts or the PC can't be reached: it goes out then, whatever failed before it. */
    holdForStart(text: string): void;
    /** Drops one item. */
    remove(id: number): void;
    /** Takes a waiting or failed item out of the line and in front of what is in the box; `put` is the box when it isn't `draft`. */
    edit(id: number, put?: (next: (prev: string) => string) => void): void;
    /** Puts an item removed a moment ago back at its place; nothing happens when it is already there. */
    reinsert(item: HeldMessage, index: number): void;
    /** Puts a failed item back in line, ahead of any other failed one. */
    retry(id: number): void;
    /** Offers a queued item to the running reply; it stays queued when the reply can't take it. */
    steer(id: number): void;
    /** The chat's box text. */
    draft: string;
    setDraft(next: string | ((prev: string) => string)): void;
    /** The box holds a spoken message that came back because its cloud provider was declined. */
    notSent: boolean;
    /** Stop is returning this chat's queue to its box, so nothing in it sends. */
    returning: boolean;
    /** The chat refused the last try as busy, so the queue waits and tries again. */
    busyRetry: boolean;
    /** Marks the Stop; false when that could not be saved. */
    markStopped(): boolean;
    /** Returns the unsent messages to the box once the reply is over. */
    restore(): Promise<'waiting' | 'done' | 'failed'>;
    /** Removes and returns the items waiting for their chat to exist; failed ones stay. */
    takeHeld(): HeldMessage[];
    /** Puts in items that already failed to send. */
    queueHeld(sessionId: string, items: HeldMessage[]): void;
    /** Sends a new chat's first message: false when it can't start, and it rejects when GAIA refuses it. One GAIA never answered counts as taken: the chat finds out, and shows it as Not sent there. */
    deliver(sessionId: string, text: string): Promise<boolean | void>;
    /** Sends the held items in order once the chat exists. */
    flush(sessionId: string): Promise<void>;
}

/** A message taken back from the queue goes ahead of anything typed in the box since. */
export function draftWithEdited(text: string, draft: string): string {
    return draft.trim() ? `${text}\n\n${draft}` : text;
}

export function useComposerQueue(sessionId: string | null): ComposerQueue {
    const client = useGaiaClient();
    const queryClient = useQueryClient();
    const key = sessionId ?? NEW_CHAT;
    const held = useComposerQueueStore((state) => state.byChat[key] ?? NONE);
    const draft = useComposerQueueStore((state) => state.drafts[key] ?? '');
    const notSent = useComposerQueueStore((state) => (state.notSent ?? []).includes(key));
    const returning = useComposerQueueStore((state) => (state.returning ?? []).includes(key));
    const busyRetry = useComposerQueueStore((state) => (state.busy ?? []).includes(key));

    const holdForStart = useCallback((text: string) => change(key, (items) => aheadOfFailed(items, newItem(text, 'queued'))), [key]);
    const holdBehind = useCallback((text: string) => change(key, (items) => enqueue(items, text, 'queued')), [key]);
    // What failed in the new-chat line belongs to no chat yet, so it holds nothing back.
    const hold = key === NEW_CHAT ? holdForStart : holdBehind;

    const queueHeld = useCallback((chat: string, items: HeldMessage[]) => change(chat, (list) => [...list, ...items]), []);

    const start = useCallback(
        async (chat: string, text: string, { replaceFrom, newChat }: { replaceFrom?: number; newChat?: boolean }) => {
            if (!client) throw new GaiaConfigError('mobileApp.error.noConnection');
            // Only once GAIA took it does it leave the queue; one it never took shows as Not sent.
            return new Promise<boolean>((resolve, reject) => {
                const started = sendTurn({ client, queryClient }, chat, text, {
                    // Covers a send counted as taken on a dropped line that GAIA never saved.
                    keep: (unsent, error, from) => queueUnsent(chat, unsent, error, from),
                    waitWhenUndecided: true,
                    replaceFrom,
                    newChat,
                    onQueuedOutcome: (outcome) => (outcome.taken ? resolve(true) : reject(outcome.error)),
                });
                if (!started) resolve(false);
            });
        },
        [client, queryClient],
    );

    const deliver = useCallback((chat: string, text: string) => start(chat, text, { newChat: true }), [start]);

    const flush = useCallback(
        async (chat: string) => {
            const here = sameSide();
            if (client) await settleOffered(client, chat);
            if (!here()) return;
            await flushHeld(
                chat,
                (id, text, replaceFrom) => start(id, text, { replaceFrom }),
                async (id, questionId, asked) => {
                    if (!client) throw new GaiaConfigError('mobileApp.error.noConnection');
                    if (!asked) return stillReplaces({ client, queryClient }, id, questionId);
                    const standing = await checkWaitingRetry({ client, queryClient }, id, questionId, asked);
                    return standing === 'send' ? questionId : standing;
                },
            );
        },
        [client, queryClient, start],
    );

    const dropItem = useCallback((id: number) => change(key, (items) => remove(items, id)), [key]);

    const reinsert = useCallback(
        (item: HeldMessage, index: number) =>
            change(key, (items) => (items.some((m) => m.id === item.id) ? items : [...items.slice(0, index), item, ...items.slice(index)])),
        [key],
    );

    const retry = useCallback((id: number) => change(key, (items) => sentAgain(items, id)), [key]);

    const setDraft = useCallback(
        (next: string | ((prev: string) => string)) =>
            useComposerQueueStore.setState((state) => {
                const prev = state.drafts[key] ?? '';
                return { notSent: withoutNotSent(state, key), drafts: { ...state.drafts, [key]: typeof next === 'function' ? next(prev) : next } };
            }),
        [key],
    );

    const edit = useCallback(
        (id: number, put: (next: (prev: string) => string) => void = setDraft) => {
            const item = itemsOf(key).find((m) => m.id === id && (m.state === 'queued' || m.state === 'failed'));
            if (!item) return;
            change(key, (items) => remove(items, id));
            put((prev) => draftWithEdited(item.text, prev));
        },
        [key, setDraft],
    );

    const steer = useCallback(
        (id: number) => {
            const item = itemsOf(key).find((m) => m.id === id && m.state === 'queued');
            if (!item || !client) return;
            change(key, (items) => promote(items, id, 'queued', 'sending'));
            client.sendFollowUp(key, item.text).then(
                onThisSide(() => change(key, (items) => promote(items, id, 'sending', 'delivered'))),
                onThisSide((err: unknown) => {
                    if (!(err instanceof GaiaConsentDeclinedError)) return change(key, (items) => steerRefused(items, id));
                    change(key, (items) => items.map((m) => (m.id === id ? { ...m, ...failureOf(err), state: 'failed' } : m)));
                }),
            );
        },
        [client, key],
    );

    const markStopped = useCallback(() => setReturning(key, true), [key]);
    const restore = useCallback(() => restoreStopped(client ?? null, key), [client, key]);

    const takeHeld = useCallback(() => {
        const waiting = itemsOf(NEW_CHAT).filter((m) => m.state === 'queued');
        change(NEW_CHAT, (items) => items.filter((m) => m.state !== 'queued'));
        return waiting;
    }, []);

    return { held, hold, holdForStart, remove: dropItem, edit, reinsert, retry, steer, draft, setDraft, notSent, returning, busyRetry, markStopped, restore, takeHeld, queueHeld, deliver, flush };
}

/** Keeps the chat's queue in step with the running reply's follow-up events. */
export function useFollowUpEvents(sessionId: string, events: readonly StreamEvent[]): { unavailable: boolean } {
    const seen = useRef(0);
    useEffect(() => {
        if (events.length < seen.current) seen.current = 0;
        for (const event of events.slice(seen.current)) applyFollowUpEvent(sessionId, event);
        seen.current = events.length;
    }, [sessionId, events]);
    return { unavailable: events.some((e) => e.type === 'followup_unavailable') };
}
