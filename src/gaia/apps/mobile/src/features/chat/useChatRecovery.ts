// Copyright(C) 2026 Advanced Micro Devices, Inc. All rights reserved.
// SPDX-License-Identifier: MIT

import { useQueryClient } from '@tanstack/react-query';
import { useEffect, useRef } from 'react';

import { GaiaApiError } from '@/api/errors';
import { isUnanswered, refreshAfterReconnect, resumeUndecided, useGaiaClient, useMessages, useSession } from '@/data';
import { queueNotSent, queueUnsent } from '@/features/composer/composerQueue';
import { useChatError, useChatStatus } from '@/state/chatStreamSelectors';
import { markChatGone, useUndecidedSends } from '@/state/undecidedSends';

/** Catches the chat up when the PC answers again (`pcAnsweredAt` changes), and settles what an earlier launch left undecided. */
export function useChatRecovery(sessionId: string, pcAnsweredAt: number): { refresh: () => void } {
    const client = useGaiaClient();
    const queryClient = useQueryClient();
    const messages = useMessages(sessionId);
    const session = useSession(sessionId);
    const status = useChatStatus(sessionId);
    const turnError = useChatError(sessionId);
    const undecided = useUndecidedSends(sessionId);

    const refresh = () => {
        if (client) void refreshAfterReconnect({ client, queryClient }, sessionId);
    };
    const behind = status === 'idle' && (undecided.length > 0 || [messages.error, session.error, turnError].some(isUnanswered));
    const catchUp = useRef(refresh);
    useEffect(() => {
        catchUp.current = () => {
            if (behind) refresh();
        };
    });
    const seenAt = useRef(pcAnsweredAt);
    useEffect(() => {
        if (pcAnsweredAt === seenAt.current) return;
        seenAt.current = pcAnsweredAt;
        catchUp.current();
    }, [pcAnsweredAt]);

    useEffect(() => {
        if (client) resumeUndecided({ client, queryClient }, sessionId, (text, error, replaceFrom) => {
            // Any other reason belongs to the earlier launch.
            if (error?.messageKey === 'queue.errorSameText') queueUnsent(sessionId, text, error, replaceFrom);
            else queueNotSent(sessionId, text, replaceFrom);
        });
    }, [client, queryClient, sessionId, undecided]);

    const deleted = messages.error instanceof GaiaApiError && messages.error.status === 404;
    useEffect(() => {
        if (deleted) markChatGone(sessionId);
    }, [deleted, sessionId]);

    return { refresh };
}
