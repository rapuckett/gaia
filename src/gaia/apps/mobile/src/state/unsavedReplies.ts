// Copyright(C) 2026 Advanced Micro Devices, Inc. All rights reserved.
// SPDX-License-Identifier: MIT

import { create } from 'zustand';

import type { Message, StreamEvent } from '@/api/client.types';

/** A reply the PC couldn't save (`done.not_saved`): this phone's memory holds the only copy. */
export interface UnsavedReply {
    /** Negative, so no action treats the row as saved on the PC. */
    id: number;
    /** The question it answers, as the chat showed it; null when the phone never saw it. */
    question: Message | null;
    /** The newest saved message before the question. */
    after: number;
    endedAt: string;
    content: string;
    events: readonly StreamEvent[];
    done: StreamEvent;
    stopState?: 'stopped' | 'unconfirmed';
    failed?: boolean;
    failure?: string;
    retryable?: boolean;
}

export const useUnsavedRepliesStore = create<{ chats: Readonly<Record<string, readonly UnsavedReply[]>> }>(() => ({ chats: {} }));

const NONE: readonly UnsavedReply[] = [];
let made = 0;

/** Far below any temporary id a send uses. */
export const unsavedId = () => -(Number.MAX_SAFE_INTEGER - ++made);

export const unsavedOf = (sessionId: string) => useUnsavedRepliesStore.getState().chats[sessionId] ?? NONE;

export const useUnsavedReplies = (sessionId: string) => useUnsavedRepliesStore((s) => s.chats[sessionId] ?? NONE);

export function addUnsavedReply(sessionId: string, reply: UnsavedReply): void {
    useUnsavedRepliesStore.setState((s) => ({ chats: { ...s.chats, [sessionId]: [...(s.chats[sessionId] ?? NONE), reply] } }));
}

export function dropUnsavedReplies(): void {
    useUnsavedRepliesStore.setState({ chats: {} });
}

/** The transcript with each unsaved reply under its question, wherever a fresh read of the chat has left it. */
export function withUnsaved(messages: readonly Message[], replies: readonly UnsavedReply[], row: (reply: UnsavedReply) => Message): readonly Message[] {
    if (!replies.length) return messages;
    const out = [...messages];
    const placed = new Set<number>();
    for (const reply of replies) {
        const { question, after } = reply;
        let at = question ? out.findIndex((m) => m.id === question.id) : -1;
        // A question that had no saved id yet may have one by now.
        if (at < 0 && question && question.id < 0) at = out.findIndex((m) => m.role === 'user' && m.id > after && m.content.trim() === question.content.trim());
        const rows = [row(reply)];
        if (at >= 0) at += 1;
        else {
            // The chat was cut back to before this exchange, so the reply went with it.
            if ((question?.id ?? 0) > 0 || (after > 0 && !out.some((m) => m.id === after))) continue;
            if (question) rows.unshift(question);
            const later = out.findIndex((m) => !placed.has(m.id) && (m.id > after || m.id < 0));
            at = later < 0 ? out.length : later;
        }
        out.splice(at, 0, ...rows);
        for (const m of rows) placed.add(m.id);
    }
    return out;
}
