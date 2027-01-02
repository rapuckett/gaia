// Copyright(C) 2026 Advanced Micro Devices, Inc. All rights reserved.
// SPDX-License-Identifier: MIT

import { memo } from 'react';

import { MAX_STREAM_RECONNECTS } from '@webui/utils/streamErrors.core';

import type { Message } from '@/api/client.types';
import { GaiaApiError } from '@/api/errors';
import { useMessages } from '@/data';
import { useT } from '@/i18n/useT';
import { useChatTurn, useIsRetrying } from '@/state/chatStreamSelectors';
import { useUndecidedSends } from '@/state/undecidedSends';
import { Notice, Presence, Stack } from '@/ui';

import { useAnswerComparison } from '../compare/useAnswerComparison';
import { ChatPrompts } from '../ChatPrompts';
import { HistoryNotice, historyNoticeText } from '../HistoryNotice';
import { liveStatusLine } from '../liveStatus';
import { ownsTryAgain, TailIssues } from '../ReplyErrors';
import { buildTail, serverDownReplyId, type TurnTail as Tail } from '../tailState';
import { TurnTail } from '../TurnTail';
import { useTranscript } from './useTranscript';

const NO_MESSAGES: never[] = [];

/** What goes under the saved messages; a chat made by a retired agent can be read but not continued. */
export function tailFor(saved: readonly Message[], turn: Parameters<typeof buildTail>[1], retiredAgent: string | null): Tail | null {
    const built = buildTail(saved, turn);
    return built && retiredAgent ? { ...built, canTryAgain: false, canContinue: false } : built;
}

export interface LiveTailProps {
    sessionId: string;
    retiredAgent: string | null;
    /** The chat's model runs on this PC (not a remote one). */
    local: boolean;
    onTryAgain: (replyId: number | null) => void;
    onContinue: () => void;
}

/** The running or just-ended turn under the transcript. It reads the live turn itself, so the list around it stays still while tokens arrive. */
export const LiveTail = memo(function LiveTail({ sessionId, retiredAgent, local, onTryAgain, onContinue }: LiveTailProps) {
    const t = useT();
    const turn = useChatTurn(sessionId);
    const retrying = useIsRetrying(sessionId);
    const messages = useMessages(sessionId);
    const saved = useTranscript(sessionId, messages.data?.messages ?? NO_MESSAGES);
    const undecided = useUndecidedSends(sessionId).length > 0;
    const { comparing } = useAnswerComparison(sessionId);
    const busy = turn.status !== 'idle';
    const refused = turn.error instanceof GaiaApiError && turn.error.status < 500;
    // The person can't act on it until the PC answers, so this stands in for the failure and its Try again.
    const cannotTell = !busy && undecided && !refused && (!!turn.error || messages.isError);
    const ended = tailFor(
        saved,
        { ...turn, failed: turn.failed, failure: turn.failure, retryable: turn.retryable, policyAlert: turn.policyAlert, stopState: turn.stopState, stopError: turn.stopError },
        retiredAgent,
    );
    const tail = cannotTell ? null : ended;
    const lastReply = saved.filter((m) => m.role !== 'system').at(-1);
    // A failed saved reply carries its own Try again, so the tail leaves it out.
    const replyHasTryAgain =
        !!tail && !tail.live && tail.replyId !== null && lastReply?.id === tail.replyId &&
        ownsTryAgain(lastReply, { fixShownBelow: serverDownReplyId(tail) === lastReply.id, latest: true, busy: busy || comparing, readOnly: !!retiredAgent });
    const historyNotice = historyNoticeText(turn.events);
    const line = turn.reconnecting
        ? t('live.reconnectingStream', { attempt: turn.reconnecting, max: MAX_STREAM_RECONNECTS })
        : liveStatusLine(turn.events, { waitingOnPerson: !!turn.pendingPermission || !!turn.pendingQuestion, answering: turn.liveText !== '' }, t);

    return (
        <>
            {historyNotice ? <HistoryNotice text={historyNotice} /> : null}
            {tail ? (
                <TurnTail
                    sessionId={sessionId}
                    tail={replyHasTryAgain ? { ...tail, canTryAgain: false } : tail}
                    line={line}
                    awaitingUser={!!turn.pendingPermission || !!turn.pendingQuestion}
                    retrying={retrying}
                    onTryAgain={() => onTryAgain(tail.replyId)}
                    onContinue={onContinue}
                />
            ) : null}
            {tail ? <TailIssues tail={tail} local={local} /> : null}
            <Presence show={cannotTell}>
                <Stack paddingX="gutter" paddingY="sm">
                    <Notice tone="info" role="status" message={t('mobileApp.chat.sendUndecided')} testID="send-undecided" />
                </Stack>
            </Presence>
            <ChatPrompts sessionId={sessionId} question={turn.pendingQuestion} confirmation={turn.pendingConfirmation} />
        </>
    );
});
