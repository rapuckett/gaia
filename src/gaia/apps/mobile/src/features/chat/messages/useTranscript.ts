// Copyright(C) 2026 Advanced Micro Devices, Inc. All rights reserved.
// SPDX-License-Identifier: MIT

import { useMemo } from 'react';

import { cardsFromEvents } from '@webui/utils/renderCards.core';

import type { Message } from '@/api/client.types';
import { useT, type Translate } from '@/i18n/useT';
import { useUnsavedReplies, withUnsaved, type UnsavedReply } from '@/state/unsavedReplies';

import { endRunningSteps, stepsFromEvents } from '../activity/stepsFromEvents';
import { indexFailuresFromEvents } from '../IndexFailures';
import { libraryNoticesFromEvents } from '../LibraryNotices';

function unsavedRow(sessionId: string, reply: UnsavedReply, t: Translate): Message {
    const { done, events } = reply;
    const all = [...events, done];
    const steps = endRunningSteps(stepsFromEvents(events, t), Date.parse(reply.endedAt));
    const cards = cardsFromEvents([...events]);
    return {
        id: reply.id,
        session_id: sessionId,
        role: 'assistant',
        content: reply.content,
        created_at: reply.endedAt,
        rag_sources: null,
        agentSteps: steps.length ? steps : undefined,
        cards: cards.length ? cards : undefined,
        stats: done.stats,
        turnSummary: done.turn_summary,
        libraryNotices: libraryNoticesFromEvents(all),
        indexFailures: indexFailuresFromEvents(all),
        stopState: reply.stopState,
        failed: reply.failed || undefined,
        failure: reply.failure,
        retryable: reply.retryable,
        notSaved: done.not_saved,
    };
}

/** The chat as the screen shows it: what was read from the PC, plus the replies it couldn't save. */
export function useTranscript(sessionId: string, saved: readonly Message[]): readonly Message[] {
    const t = useT();
    const replies = useUnsavedReplies(sessionId);
    return useMemo(() => withUnsaved(saved, replies, (reply) => unsavedRow(sessionId, reply, t)), [saved, replies, sessionId, t]);
}
