// Copyright(C) 2026 Advanced Micro Devices, Inc. All rights reserved.
// SPDX-License-Identifier: MIT

import { useEffect, useRef } from 'react';
import { AppState } from 'react-native';

import { readsAloudWhenDone } from '@webui/utils/autoReadAloud.core';
import { cleanToolCallContent } from '@webui/utils/toolCallContent';

import type { Message } from '@/api/client.types';
import { useSpeechSettings, type ChatStream } from '@/data';
import { useSpeech } from '@/features/voice/speech';
import { useVoicePrefs } from '@/features/voice/voicePrefs';
import { useAppActivity } from '@/state/appActivity';

import { useReadAloudVoice } from './ReadAloud';
import { useReadAloudStore } from './readAloudStore';
import { startedTalkBack, stopTalkBack, takeDictated, takeVoiced, talkBackReply } from './talkBack';

/** The key the bubble's button and the store share for a saved reply. */
export function readAloudId(message: Message): string {
    return `${message.session_id}:${message.id}`;
}

/**
 * A chat's read-aloud upkeep: with "Read each reply aloud" on, or after a dictated message with talk-back on, a reply that
 * finishes here is read on the phone's own voice; leaving the chat stops one of its replies being read. Voice mode speaks the
 * replies to its own messages; any other reply that finishes behind it is read once it closes.
 */
export function useChatReadAloud(sessionId: string, stream: Pick<ChatStream, 'status' | 'error' | 'stopState' | 'failed' | 'failure'>, saved: Message[]): void {
    const { speech, os } = useSpeech();
    const voice = useReadAloudVoice();
    const auto = useSpeechSettings().data?.auto === true;
    const talkBack = useVoicePrefs((s) => s.talkBack);
    const busy = stream.status !== 'idle';
    const wasBusy = useRef(busy);
    const voiceRef = useRef(voice);
    const voiceOpen = useAppActivity((s) => s.voiceOpen);
    const whenClosed = useRef<(() => void) | null>(null);
    useEffect(() => {
        voiceRef.current = voice;
    });

    useEffect(() => {
        const ended = wasBusy.current && !busy;
        wasBusy.current = busy;
        if (!ended) return;
        const dictated = takeDictated(sessionId);
        const { voiceOpen: behindVoice } = useAppActivity.getState();
        // A reply voice mode was closed on is read like any other.
        if (takeVoiced(sessionId) && behindVoice) return;
        const viaTalkBack = dictated && talkBack;
        if ((!auto && !viaTalkBack) || !speech || stream.error) return;
        // The turn ends in the same render the transcript gains its reply; a failed re-read leaves the sent question last.
        const reply = saved.filter((m) => m.role !== 'system').at(-1);
        if (!reply || reply.role !== 'assistant' || reply.id <= 0) return;
        if (!readsAloudWhenDone({ ...reply, stopState: reply.stopState ?? stream.stopState, failed: reply.failed || stream.failed, failure: reply.failure ?? stream.failure })) return;
        const id = readAloudId(reply);
        const text = cleanToolCallContent(reply.content, false);
        const readReply = () => {
            if (!auto) {
                void talkBackReply(speech, os, id, text, voiceRef.current);
                return;
            }
            // "Read each reply aloud" was asked for, so it plays even on silent.
            void useReadAloudStore.getState().read(speech, id, text, voiceRef.current);
            if (viaTalkBack) startedTalkBack(id);
        };
        if (behindVoice) whenClosed.current = readReply;
        else readReply();
    }, [busy, auto, talkBack, sessionId, speech, os, saved, stream.error, stream.stopState, stream.failed, stream.failure]);

    useEffect(() => {
        if (voiceOpen) return;
        whenClosed.current?.();
        whenClosed.current = null;
        // Closed or reopened, voice mode no longer speaks a turn it had sent.
        takeVoiced(sessionId);
    }, [voiceOpen, sessionId]);

    useEffect(() => {
        const sub = AppState.addEventListener('change', (state) => {
            if (state !== 'active') stopTalkBack();
        });
        return () => sub.remove();
    }, []);

    useEffect(
        () => () => {
            const { messageId, stop } = useReadAloudStore.getState();
            if (messageId?.startsWith(`${sessionId}:`)) stop();
            stopTalkBack();
            whenClosed.current = null;
        },
        [sessionId],
    );
}
