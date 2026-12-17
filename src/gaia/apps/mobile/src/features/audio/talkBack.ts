// Copyright(C) 2026 Advanced Micro Devices, Inc. All rights reserved.
// SPDX-License-Identifier: MIT

import { create } from 'zustand';

import { useReadAloudStore } from './readAloudStore';

interface TalkBackState {
    /** Chats whose in-flight message had dictated words: its reply is read when it ends. */
    dictated: Readonly<Record<string, true>>;
    /** The reply that talk-back started reading, so only that reading is stopped by typing, dictating or the background. */
    readingId: string | null;
}

export const useTalkBack = create<TalkBackState>(() => ({ dictated: {}, readingId: null }));

/** Records whether the message just sent in `sessionId` had dictated words. */
export function markTurn(sessionId: string, dictated: boolean): void {
    useTalkBack.setState((s) => {
        const { [sessionId]: _was, ...rest } = s.dictated;
        return { dictated: dictated ? { ...rest, [sessionId]: true } : rest };
    });
}

/** True once for a chat whose message was dictated; the mark is spent. */
export function takeDictated(sessionId: string): boolean {
    const was = useTalkBack.getState().dictated[sessionId] === true;
    if (was) markTurn(sessionId, false);
    return was;
}

export function startedTalkBack(messageId: string): void {
    useTalkBack.setState({ readingId: messageId });
}

/** Talk-back is reading a reply right now. */
export function useTalkBackReading(): boolean {
    const reading = useTalkBack((s) => s.readingId);
    return useReadAloudStore((s) => reading !== null && s.messageId === reading);
}

/** Stops a talk-back reading, silently; a reply the person started with its own button is left alone. */
export function stopTalkBack(): void {
    const reading = useTalkBack.getState().readingId;
    if (reading === null) return;
    useTalkBack.setState({ readingId: null });
    if (useReadAloudStore.getState().messageId === reading) useReadAloudStore.getState().stop();
}

/**
 * The phone is on silent or in a call, so talk-back stays quiet. No native API here reads the iOS ring switch,
 * Android's sound mode or the call state yet; until one does, this is false and replies are read.
 */
export function phoneIsQuiet(): boolean {
    return false;
}
