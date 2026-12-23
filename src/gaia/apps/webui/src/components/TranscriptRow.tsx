// Copyright(C) 2026 Advanced Micro Devices, Inc. All rights reserved.
// SPDX-License-Identifier: MIT

import { memo, useState } from 'react';
import { MessageBubble, splitCutOff, turnEnding } from './MessageBubble';
import { canRegenerate } from '../utils/turnEnding.core';
import { EarlierKeptNotice, HistoryNotice, IndexFailureNotices, LibraryNotices } from './ChatNotices';
import { RetryWithMenu } from './RetryWithMenu';
import { AnswerComparison } from './AnswerComparison';
import { ModelServerDownNotice } from './ModelServerDownNotice';
import { ChatAgentRecovery } from './ChatAgentRecovery';
import { agentsFault as isAgentsFault } from '../utils/agentRecovery.core';
import { NativeAgentFailedNotice } from './NativeAgentFailedNotice';
import type { Comparison } from '../hooks/useAnswerComparison';
import type { Message } from '../types';
import { retryWontHelp } from '../utils/failedTurn';
import { answersRunningReply } from '../utils/replyTarget.core';

export interface TranscriptRowProps {
    message: Message;
    className?: string;
    notice?: string;
    /** This reply is to a question asked again without an answer, so the earlier answer is still above. */
    earlierKept?: boolean;
    /** A reply is running or about to; message actions wait for it. */
    busy: boolean;
    /** The chat's agent is retired, so it can be read but not continued. */
    readOnly: boolean;
    /** The opening message, drawn before it is sent. */
    unsent: boolean;
    isLast: boolean;
    /** Any answer comparison is open in this chat. */
    comparing: boolean;
    /** The comparison under this message, if it has one. */
    comparison: Comparison | null;
    laterCount: number;
    latencyMs?: number;
    answeredBy?: string | null;
    editing: boolean;
    editDraft: string | null;
    onDelete: (messageId: number) => void;
    onResend: (message: Message) => void;
    /** Stops the running reply, when it can be stopped. */
    onStopReply?: () => void;
    resendState?: 'running' | 'locked';
    onEditStart: (messageId: number) => void;
    onEditDraft: (text: string) => void;
    onEdit: (message: Message, text: string) => void;
    onEditCancel: () => void;
    onRegenerate: (message: Message) => void;
    onRetryWith: (message: Message, model: string) => void;
    onTryAgain: (message: Message) => void;
    onContinue: () => void;
    onKeepAnswer: (which: 'original' | 'retry') => void;
    onCloseComparison: () => void;
}

/** The agent couldn't start, crashed or its stream ended (`done.failure`). */
const AGENT_FAILED = 'agent_failed';

/** One message in the transcript; memoised so a streaming reply redraws only itself. */
export const TranscriptRow = memo(function TranscriptRow({
    message: msg, className, notice, earlierKept, busy, readOnly, unsent, isLast, comparing, comparison, laterCount, latencyMs, answeredBy,
    editing, editDraft, onDelete, onResend, onStopReply, resendState, onEditStart, onEditDraft, onEdit, onEditCancel, onRegenerate, onRetryWith,
    onTryAgain, onContinue, onKeepAnswer, onCloseComparison,
}: TranscriptRowProps) {
    const cutOff = msg.role === 'assistant' && turnEnding(msg.content, msg.stopState) === 'interrupted';
    const cutOffAfterTools = cutOff && !!splitCutOff(msg.content)?.tools;
    const stopped = msg.role === 'assistant' && msg.stopState === 'stopped' && !msg.stopError;
    // A failed turn that cannot succeed on asking again offers no Try again (#7981):
    // the server's classification when it saved one, else what its text says.
    const failedRetryable = msg.failed === true
        && (msg.retryable ?? !retryWontHelp(msg.content));
    const canTryAgain = (failedRetryable || cutOff || stopped) && !busy && !readOnly && isLast;
    const canRetry = !canTryAgain && canRegenerate(msg, { latest: isLast, busy, comparing, retiredAgent: readOnly });
    const serverDown = msg.failure === 'model_server_down' && isLast && !busy;
    const canChange = !busy && !unsent && msg.role === 'user' && !readOnly;
    // The message the running reply answers may not be saved yet, so only earlier ones offer these.
    const saved = !answersRunningReply(busy, isLast);
    const canResend = !unsent && saved && msg.role === 'user' && !readOnly;
    const model = msg.stats?.model ?? answeredBy;
    // The model server or the model itself failed: switching agents wouldn't help.
    const agentsFault = isAgentsFault(msg);
    const recovers = agentsFault && canTryAgain;
    // Only when the agent itself stopped: a model, server or key error keeps its own fix, which Full-featured would need too.
    const ranOnNative = agentsFault && msg.failure === AGENT_FAILED && msg.agentProgram === 'gaiacpp' && isLast && !busy;
    // The recovery card names the real cause and its fixes; the generic failure above it would contradict them.
    const [agentProblem, setAgentProblem] = useState(false);
    const replaced = recovers && agentProblem;
    return (
        <div className={className} data-message-id={msg.id} data-role={msg.role}>
            {notice && <HistoryNotice text={notice} />}
            {msg.libraryNotices && msg.libraryNotices.length > 0 && (
                <LibraryNotices notices={msg.libraryNotices} />
            )}
            {!replaced && <MessageBubble
                message={msg}
                agentSteps={msg.role === 'assistant' ? msg.agentSteps : undefined}
                onDelete={!unsent && saved ? onDelete : undefined}
                onResend={canResend ? onResend : undefined}
                replying={busy}
                onStopReply={onStopReply}
                resendState={canResend ? resendState : undefined}
                onEditStart={canChange ? () => onEditStart(msg.id) : undefined}
                editing={editing}
                editDraft={editDraft}
                onEditDraft={onEditDraft}
                onEdit={onEdit}
                onEditCancel={onEditCancel}
                laterCount={laterCount}
                onRegenerate={canRetry && !unsent ? () => onRegenerate(msg) : undefined}
                extraActions={canRetry ? (
                    <RetryWithMenu answeredBy={model} onPick={(picked) => onRetryWith(msg, picked)} />
                ) : undefined}
                onTryAgain={canTryAgain ? () => onTryAgain(msg) : undefined}
                onContinue={canTryAgain && (stopped || cutOffAfterTools) ? onContinue : undefined}
                latest={msg.role === 'assistant' && isLast}
                latencyMs={latencyMs}
                fixShownBelow={serverDown}
            />}
            {earlierKept && <EarlierKeptNotice />}
            {!replaced && msg.role === 'assistant' && msg.indexFailures && msg.indexFailures.length > 0 && (
                <IndexFailureNotices failures={msg.indexFailures} />
            )}
            {serverDown && <ModelServerDownNotice />}
            {recovers ? (
                <ChatAgentRecovery key={msg.id} onTryAgain={() => onTryAgain(msg)} onProblem={setAgentProblem} otherwise={ranOnNative ? <NativeAgentFailedNotice /> : null} />
            ) : ranOnNative && <NativeAgentFailedNotice />}
            {comparison && (
                <AnswerComparison
                    original={msg}
                    originalModel={model}
                    originalLatencyMs={latencyMs}
                    state={comparison.state}
                    keeping={comparison.keeping}
                    onKeep={onKeepAnswer}
                    onClose={onCloseComparison}
                />
            )}
        </div>
    );
});
