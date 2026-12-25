// Copyright(C) 2026 Advanced Micro Devices, Inc. All rights reserved.
// SPDX-License-Identifier: MIT

import { create } from 'zustand';

import { dropChatAttached } from './attachments';

/** A sent message no answer has acknowledged: only the chat, read back from the PC, says whether it arrived. */
export interface UndecidedSend {
    /** Negative, so it can stand in for the message's id until the PC gives it one. */
    readonly id: number;
    readonly text: string;
    /** The saved messages from before this send; null when none had been read. */
    readonly known: readonly number[] | null;
    /** `known` was read just before this send, so a saved copy not in it is this one. */
    readonly fresh?: boolean;
    /** When it was sent, by this phone's clock. */
    readonly at: string;
    /** The saved question it asks again. */
    readonly replaceFrom?: number;
}

interface UndecidedState {
    byChat: Readonly<Record<string, readonly UndecidedSend[]>>;
    /** Chats deleted on the PC: nothing of theirs is kept for the next launch. */
    gone: readonly string[];
}

export const useUndecidedStore = create<UndecidedState>(() => ({ byChat: {}, gone: [] }));

const NONE: readonly UndecidedSend[] = [];

export const undecidedOf = (chat: string) => useUndecidedStore.getState().byChat[chat] ?? NONE;

export const useUndecidedSends = (chat: string) => useUndecidedStore((s) => s.byChat[chat] ?? NONE);

let lastId = 0;

export function noteUndecided(chat: string, sent: Omit<UndecidedSend, 'id'>): number {
    // Two sends in one millisecond still get their own ids.
    lastId = Math.min(lastId - 1, -Date.now());
    const send: UndecidedSend = { id: lastId, ...sent };
    useUndecidedStore.setState(({ byChat }) => ({ byChat: { ...byChat, [chat]: [...(byChat[chat] ?? NONE), send] } }));
    return send.id;
}

export function settleUndecided(chat: string, id: number | undefined): void {
    if (!undecidedOf(chat).some((s) => s.id === id)) return;
    useUndecidedStore.setState(({ byChat }) => ({ byChat: { ...byChat, [chat]: byChat[chat]!.filter((s) => s.id !== id) } }));
}

/** Drops what was attached there too: nothing can be sent to it any more. */
export function markChatGone(chat: string): void {
    dropChatAttached(chat);
    if (useUndecidedStore.getState().gone.includes(chat)) return;
    useUndecidedStore.setState(({ gone }) => ({ gone: [...gone, chat] }));
}
