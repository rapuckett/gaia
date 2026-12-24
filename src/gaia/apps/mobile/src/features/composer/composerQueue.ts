// Copyright(C) 2026 Advanced Micro Devices, Inc. All rights reserved.
// SPDX-License-Identifier: MIT

import { useQueryClient } from '@tanstack/react-query';
import { useCallback, useEffect, useRef } from 'react';
import { create } from 'zustand';

import {
    enqueue,
    failDelivered,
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
import { GaiaApiError, GaiaConfigError, GaiaConsentDeclinedError, GaiaError } from '@/api/errors';
import type { MessageKey, Params } from '@webui/i18n/registry';
import { sendTurn, useGaiaClient } from '@/data';

/** Where text typed before its chat exists waits. */
const NEW_CHAT = '';

/** A failed send as plain data: the catalog key and params (and the PC's status and reason), so the row is translated when it is drawn. */
export interface QueueFailure {
    messageKey: MessageKey;
    params: Params;
    status?: number;
    detail?: string;
}

export type HeldMessage = QueuedMessage & { failure?: QueueFailure };

const NONE: HeldMessage[] = [];

/** Our own errors keep their key and params; any other error is just its message, shown as the detail. */
export function failureOf(err: unknown): { error: string; failure?: QueueFailure } {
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
    /** Chats whose message came back to the box because its cloud provider was declined, until the box is edited or sent. */
    notSent?: readonly string[];
}

export const useComposerQueueStore = create<QueueState>(() => ({ byChat: {}, drafts: {}, returning: [], busy: [], notSent: [] }));

const withoutNotSent = (state: QueueState, chat: string) => (state.notSent ?? []).filter((id) => id !== chat);

/** The person declined the cloud provider: the message goes back in the box, with those waiting behind it, which would only ask again. */
export function returnToDraft(chat: string, text: string): void {
    useComposerQueueStore.setState((state) => {
        const items = state.byChat[chat] ?? NONE;
        const texts = [text, ...items.filter((m) => m.state === 'queued').map((m) => m.text)];
        return {
            drafts: { ...state.drafts, [chat]: draftWithEdited(texts.join('\n\n'), state.drafts[chat] ?? '') },
            byChat: { ...state.byChat, [chat]: items.filter((m) => m.state !== 'queued') },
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
    setTimeout(() => setBusy(chat, false), QUEUE_BUSY_WAIT_MS);
}

/** A refusal meaning "not now": another turn holds the chat (409), or the model (429). */
const isBusyRefusal = (err: unknown) => err instanceof GaiaApiError && (err.status === 409 || err.status === 429);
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
    useComposerQueueStore.setState((state) => ({ byChat: { ...state.byChat, [chat]: edit(state.byChat[chat] ?? NONE) } }));
}

const itemsOf = (chat: string) => useComposerQueueStore.getState().byChat[chat] ?? NONE;

/** GAIA no longer has this chat (deleted), so its queue can never be sent: dropped, as the PC does. */
function dropGone(chat: string): void {
    console.warn(`Chat ${chat} no longer exists; dropping its queued messages`);
    change(chat, () => []);
    setReturning(chat, false);
}

/** Keeps a question that left the chat to be asked again but didn't go out: next in line, or shown as Not sent with its reason. */
export function queueUnsent(chat: string, text: string, err?: GaiaError): void {
    if (err instanceof GaiaConsentDeclinedError) {
        returnToDraft(chat, text);
        return;
    }
    const waits = err === undefined || isBusyRefusal(err);
    const { error, failure } = failureOf(err);
    change(chat, (items) => {
        const held = enqueue(items, text, 'starting');
        const { id } = held[held.length - 1];
        return waits ? notStarted(held, id) : markFailure(notStarted(held, id, error), id, failure);
    });
    if (err !== undefined && waits) holdBusy(chat);
}

export type SendHeld = (sessionId: string, text: string) => Promise<boolean | void>;

/**
 * Sends the chat's held messages in order. A message that can't go (a turn is
 * already running) waits in line; one whose send failed stays `failed`, and
 * holds back the rest so order is kept.
 */
export async function flushHeld(sessionId: string, send: SendHeld): Promise<void> {
    // Text typed while the chat was being created belongs to it now.
    const early = itemsOf(NEW_CHAT);
    if (early.length) {
        change(NEW_CHAT, () => []);
        change(sessionId, (items) => [...items, ...early]);
    }
    for (let next = nextToSend(itemsOf(sessionId)); next && !isReturning(sessionId) && !isBusy(sessionId); next = nextToSend(itemsOf(sessionId))) {
        const { id, text } = next;
        change(sessionId, (items) => promote(items, id, 'queued', 'starting'));
        try {
            const sent = await send(sessionId, text);
            if (sent === false) {
                change(sessionId, (items) => notStarted(items, id));
                return;
            }
        } catch (err) {
            if (isBusyRefusal(err)) {
                change(sessionId, (items) => notStarted(items, id));
                holdBusy(sessionId);
                return;
            }
            if (isChatGone(err)) {
                dropGone(sessionId);
                return;
            }
            if (err instanceof GaiaConsentDeclinedError) {
                change(sessionId, (items) => remove(items, id));
                returnToDraft(sessionId, text);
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
    try {
        const outcome = await client.getFollowUpOutcome(sessionId);
        change(sessionId, (items) => reconcile(items, outcome));
    } catch (err) {
        if (err instanceof GaiaApiError && err.status === 409) return;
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

/** How long a stopped chat waits to learn what its reply did with an offered message before showing it as Not sent. */
export const RESTORE_SETTLE_MS = 15_000;

/**
 * After Stop, hands the chat's unsent messages back to its box once the reply is over.
 * Waits while a send or an unsettled message is open; `failed` keeps the queue and sends nothing.
 */
export async function restoreStopped(client: GaiaClient | null, sessionId: string): Promise<'waiting' | 'done' | 'failed'> {
    if (restoring.has(sessionId)) return 'waiting';
    restoring.add(sessionId);
    try {
        if (itemsOf(sessionId).some((m) => m.state === 'sending' || m.state === 'starting')) return 'waiting';
        if (needsOutcome(itemsOf(sessionId))) {
            if (client) await settleOffered(client, sessionId);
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
    /** Keeps text typed while the chat is being created. */
    hold(text: string): void;
    /** Drops one item. */
    remove(id: number): void;
    /** Takes a waiting or failed item out of the line and in front of what is in the box. */
    edit(id: number): void;
    /** Puts an item removed a moment ago back at its place; nothing happens when it is already there. */
    reinsert(item: HeldMessage, index: number): void;
    /** Puts a failed item back in line. */
    retry(id: number): void;
    /** Offers a queued item to the running reply; it stays queued when the reply can't take it. */
    steer(id: number): void;
    /** The chat's box text. */
    draft: string;
    setDraft(next: string | ((prev: string) => string)): void;
    /** The box holds a message that came back because its cloud provider was declined. */
    notSent: boolean;
    /** Stop is returning this chat's queue to its box, so nothing in it sends. */
    returning: boolean;
    /** The chat refused the last try as busy, so the queue waits and tries again. */
    busyRetry: boolean;
    /** Marks the Stop; false when that could not be saved. */
    markStopped(): boolean;
    /** Returns the unsent messages to the box once the reply is over. */
    restore(): Promise<'waiting' | 'done' | 'failed'>;
    /** Removes and returns the items held before their chat existed. */
    takeHeld(): HeldMessage[];
    /** Puts in items that already failed to send. */
    queueHeld(sessionId: string, items: HeldMessage[]): void;
    /** Sends as the chat's next turn: true once GAIA took it, false when a turn is already running; rejects when GAIA never took it. */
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

    const hold = useCallback((text: string) => change(key, (items) => enqueue(items, text, 'queued')), [key]);

    const queueHeld = useCallback((chat: string, items: HeldMessage[]) => change(chat, (list) => [...list, ...items]), []);

    const deliver = useCallback(
        async (chat: string, text: string) => {
            if (!client) throw new GaiaConfigError('mobileApp.error.noConnection');
            // Only once GAIA took it does it leave the queue; one it never took shows as Not sent.
            return new Promise<boolean>((resolve, reject) => {
                const started = sendTurn({ client, queryClient }, chat, text, {
                    // Covers a send counted as taken on a dropped line that GAIA never saved.
                    keep: (unsent, error) => queueUnsent(chat, unsent, error),
                    onQueuedOutcome: (outcome) => (outcome.taken ? resolve(true) : reject(outcome.error)),
                });
                if (!started) resolve(false);
            });
        },
        [client, queryClient],
    );

    const flush = useCallback(
        async (chat: string) => {
            if (client) await settleOffered(client, chat);
            await flushHeld(chat, deliver);
        },
        [client, deliver],
    );

    const dropItem = useCallback((id: number) => change(key, (items) => remove(items, id)), [key]);

    const reinsert = useCallback(
        (item: HeldMessage, index: number) =>
            change(key, (items) => (items.some((m) => m.id === item.id) ? items : [...items.slice(0, index), item, ...items.slice(index)])),
        [key],
    );

    const retry = useCallback((id: number) => change(key, (items) => promote(items, id, 'failed', 'queued')), [key]);

    const setDraft = useCallback(
        (next: string | ((prev: string) => string)) =>
            useComposerQueueStore.setState((state) => {
                const prev = state.drafts[key] ?? '';
                return { notSent: withoutNotSent(state, key), drafts: { ...state.drafts, [key]: typeof next === 'function' ? next(prev) : next } };
            }),
        [key],
    );

    const edit = useCallback(
        (id: number) => {
            const item = itemsOf(key).find((m) => m.id === id && (m.state === 'queued' || m.state === 'failed'));
            if (!item) return;
            change(key, (items) => remove(items, id));
            setDraft((prev) => draftWithEdited(item.text, prev));
        },
        [key, setDraft],
    );

    const steer = useCallback(
        (id: number) => {
            const item = itemsOf(key).find((m) => m.id === id && m.state === 'queued');
            if (!item || !client) return;
            change(key, (items) => promote(items, id, 'queued', 'sending'));
            client.sendFollowUp(key, item.text).then(
                () => change(key, (items) => promote(items, id, 'sending', 'delivered')),
                (err: unknown) => {
                    if (!(err instanceof GaiaConsentDeclinedError)) return change(key, (items) => steerRefused(items, id));
                    change(key, (items) => remove(items, id));
                    returnToDraft(key, item.text);
                },
            );
        },
        [client, key],
    );

    const markStopped = useCallback(() => setReturning(key, true), [key]);
    const restore = useCallback(() => restoreStopped(client ?? null, key), [client, key]);

    const takeHeld = useCallback(() => {
        const items = itemsOf(NEW_CHAT);
        change(NEW_CHAT, () => []);
        return items;
    }, []);

    return { held, hold, remove: dropItem, edit, reinsert, retry, steer, draft, setDraft, notSent, returning, busyRetry, markStopped, restore, takeHeld, queueHeld, deliver, flush };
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
