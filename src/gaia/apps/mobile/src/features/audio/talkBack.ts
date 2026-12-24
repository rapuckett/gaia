// Copyright(C) 2026 Advanced Micro Devices, Inc. All rights reserved.
// SPDX-License-Identifier: MIT

import { create } from 'zustand';

import type { SpeechOs } from '@/features/voice/speech';
import type { GaiaSpeech } from '@/features/voice/speechTypes';
import { voiceStep } from '@/features/voice/voiceSteps';

import { useReadAloudStore, type ReadAloudVoice } from './readAloudStore';

interface TalkBackState {
    /** Chats whose in-flight message had dictated words: its reply is read when it ends. */
    dictated: Readonly<Record<string, true>>;
    /** The reply that talk-back started reading, so only that reading is stopped by typing, dictating or the background. */
    readingId: string | null;
    /** Chats whose in-flight turn voice mode sent: it speaks that reply itself. */
    voiced: Readonly<Record<string, true>>;
}

export const useTalkBack = create<TalkBackState>(() => ({ dictated: {}, readingId: null, voiced: {} }));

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

/** Voice mode sent the turn now running in `sessionId`. */
export function markVoiced(sessionId: string): void {
    useTalkBack.setState((s) => ({ voiced: { ...s.voiced, [sessionId]: true } }));
}

/** True once for a chat whose turn voice mode sent; the mark is spent. */
export function takeVoiced(sessionId: string): boolean {
    const { [sessionId]: was, ...rest } = useTalkBack.getState().voiced;
    if (was) useTalkBack.setState({ voiced: rest });
    return was === true;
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

/** Whether talk-back may speak now: not in a call, on silent (Android) or over other audio. A failed check keeps it quiet. */
async function mayTalkBack(speech: GaiaSpeech): Promise<boolean> {
    try {
        const blocker = await speech.talkBackBlocker();
        voiceStep('talkBack', blocker ? 'skipped' : 'clear', blocker ? { blocker } : {});
        return blocker === null;
    } catch (err) {
        voiceStep('talkBack', 'failed', { error: err instanceof Error ? err.name : typeof err });
        console.warn("[talk back] couldn't read the phone's call and sound state", err);
        return false;
    }
}

/**
 * Reads a reply aloud unasked, unless that would intrude; a skip is silent and leaves the reply's Read aloud button. On iOS the
 * reading is ambient, so the ring switch silences it.
 */
export async function talkBackReply(speech: GaiaSpeech, os: SpeechOs, messageId: string, text: string, voice: ReadAloudVoice): Promise<void> {
    // Claimed first, so typing, dictating, leaving or the background while the phone is checked cancel it.
    useTalkBack.setState({ readingId: messageId });
    const clear = await mayTalkBack(speech);
    if (useTalkBack.getState().readingId !== messageId) return;
    if (!clear || useReadAloudStore.getState().messageId !== null) {
        useTalkBack.setState({ readingId: null });
        return;
    }
    await useReadAloudStore.getState().read(speech, messageId, text, { ...voice, ambient: os === 'ios' });
}
