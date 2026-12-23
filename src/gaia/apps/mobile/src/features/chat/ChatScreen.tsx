// Copyright(C) 2026 Advanced Micro Devices, Inc. All rights reserved.
// SPDX-License-Identifier: MIT

import { useEffect, useRef, useState } from 'react';
import { useWindowDimensions, View } from 'react-native';

import { nextToSend } from '@webui/utils/messageQueue';
import { FLAGSHIP_AGENT_ID } from '@webui/utils/newTask';

import { useAnswerQuestion, useChatStream, useMessages, useQueryFailure, useSession } from '@/data';
import { Composer, useComposerQueue } from '@/features/composer';
import { QueuedMessages } from '@/features/composer/QueuedMessages';
import { describeError, describeErrorWith, useT } from '@/i18n/useT';
import { isQuestionGone, questionCardData, resolveTypedAnswer } from '@/features/questions/questionLogic';
import { ErrorState, Notice, Screen, Stack } from '@/ui';

import { DocumentViewHost } from './documents/DocumentView';
import { ChatHeader } from './header';
import { useKeyboardUp } from './header/useKeyboardUp';
import { type ApprovalFit, PermissionPrompt } from './permission/PermissionPrompt';
import { usePermissionPrompt } from './permission/usePermissionPrompt';
import { markReplyDone } from './eyes/replyDone';
import { LiveTail, tailFor } from './messages/LiveTail';
import { MessageList } from './messages/MessageList';
import { RefreshFailedNotice } from './messages/RefreshFailedNotice';
import { registerOpenChat } from './sendToOpenChat';
import { serverDownReplyId } from './tailState';
import { useTurnAnnouncer, useTurnEnd } from './useTurnAnnouncer';

const NO_MESSAGES: never[] = [];
/** A waiting approval card's cap until the transcript's space has been measured. */
export const APPROVAL_MAX_FRACTION = 0.4;
/** About one status row: the card leaves the transcript's "Waiting for you" showing when it can. */
const WAITING_ROW_HEIGHT = 56;

export function ChatScreen({ sessionId }: { sessionId: string }) {
    const t = useT();
    const { height: windowHeight } = useWindowDimensions();
    const session = useSession(sessionId);
    const messages = useMessages(sessionId);
    const sessionFailure = useQueryFailure(session);
    const stream = useChatStream(sessionId);
    const queue = useComposerQueue(sessionId);
    const permission = usePermissionPrompt(sessionId);
    const promptRearm = useRef<(() => void) | null>(null);
    // The transcript's height plus the card's is all the card may take: the space between the header and the composer.
    // The card leaves the transcript a point, so a transcript at 0 means the footer overflowed: measure afresh from the first cap.
    // Each measurement keeps the keyboard state it was taken in: one from before the keyboard moved is only a guess.
    const keyboardUp = useKeyboardUp();
    const [list, setList] = useState({ height: -1, keyboardUp: false });
    const [card, setCard] = useState({ id: '', height: 0, keyboardUp: false });
    const cardMeasured = !!permission && card.id === permission.prompt.id;
    const fresh = cardMeasured && card.keyboardUp === keyboardUp && list.keyboardUp === keyboardUp;
    // The card decides on the full-screen page only from a measured cap, never the first guess.
    const approvalFit: ApprovalFit = fresh && list.height > 0 ? 'measured' : fresh && list.height === 0 ? 'short' : 'guess';
    const approvalMax = list.height > 0 ? list.height + (cardMeasured ? card.height : 0) - 1 : Math.round(windowHeight * APPROVAL_MAX_FRACTION);
    const answer = useAnswerQuestion();
    const stopped = useRef(false);
    const [actionError, setActionError] = useState<unknown>(null);
    const busy = stream.status !== 'idle';
    const saved = messages.data?.messages ?? NO_MESSAGES;
    useTurnAnnouncer(stream, saved);
    useTurnEnd(busy, markReplyDone);

    // A chat made by a retired agent can be read but not continued.
    const retiredAgent = session.data?.agent_type && session.data.agent_type !== FLAGSHIP_AGENT_ID ? session.data.agent_type : null;

    const tail = tailFor(saved, stream, retiredAgent);

    const question = stream.pendingQuestion && !stream.pendingQuestion.sensitive ? stream.pendingQuestion : null;

    // Messages typed while a reply runs go out one by one once it ends; after Stop they return to the box.
    const sendable = nextToSend(queue.held) !== undefined;
    const { flush, giveBack } = queue;
    useEffect(() => {
        if (busy) return;
        if (stopped.current) {
            stopped.current = false;
            giveBack();
            return;
        }
        if (sendable) void flush(sessionId);
    }, [busy, sendable, flush, giveBack, sessionId]);

    const stop = () => {
        stopped.current = true;
        stream.stop();
    };

    const answerQuestion = (message: string, asked: NonNullable<typeof question>): boolean => {
        const data = questionCardData(sessionId, asked);
        const resolved = data && resolveTypedAnswer(message, data);
        if (!resolved) {
            setActionError(t('composer.pickAnOption'));
            return false;
        }
        answer
            .mutateAsync({ session_id: sessionId, request_id: asked.request_id, value: resolved.value, display: message })
            .catch((err: unknown) => {
                // Back in the box, so nothing typed is lost; an expired question says so in its card.
                queue.setDraft((prev) => (prev.trim() ? `${message}\n\n${prev}` : message));
                if (!isQuestionGone(err)) setActionError(t.compose((say) => say('composer.answerFailed', { error: describeErrorWith(err, say) })));
            });
        return true;
    };

    const send = (message: string): boolean | void => {
        setActionError(null);
        if (retiredAgent) {
            setActionError(t('queue.errorRetiredAgent', { agent: retiredAgent }));
            return false;
        }
        if (question) return answerQuestion(message, question);
        if (busy) queue.hold(message);
        else stream.send(message);
    };
    const sendRef = useRef(send);
    useEffect(() => {
        sendRef.current = send;
    });
    useEffect(() => registerOpenChat((text) => void sendRef.current(text)), []);

    const tryAgain = (replyId: number | null) => {
        setActionError(null);
        stream.retry(replyId).catch((err: unknown) => setActionError(err));
    };
    const continueReply = () => {
        setActionError(null);
        stream.send(t('msg.continuePrompt'));
    };

    const placeholder = question
        ? t('composer.answerQuestion')
        : busy
          ? t('composer.queueNext')
          : saved.length > 0 || tail
            ? t('composer.reply')
            : undefined;
    const disabledReason = retiredAgent ? t('chat.retiredReadOnly', { agent: retiredAgent }) : undefined;

    return (
        <Screen
            keyboard="avoid"
            footerBleed
            header={<ChatHeader sessionId={sessionId} />}
            footer={
                // Pinned to the bottom: anything here changing height moves the approval card, so its taps wait again.
                <View testID="chat-footer" onLayout={() => promptRearm.current?.()}>
                    {actionError ? (
                        <Stack paddingX="lg">
                            <Notice
                                tone="danger"
                                message={describeError(actionError, t)}
                                action={{ label: t('chat.dismissError'), onPress: () => setActionError(null) }}
                                testID="action-error"
                            />
                        </Stack>
                    ) : null}
                    {permission ? (
                        // Capped so the composer below always fits; a taller card scrolls its details inside itself.
                        <View
                            key={permission.prompt.id}
                            testID="chat-approval"
                            onLayout={(e) => {
                                const height = Math.round(e.nativeEvent.layout.height);
                                setCard((c) => (c.id === permission.prompt.id && c.height === height && c.keyboardUp === keyboardUp ? c : { id: permission.prompt.id, height, keyboardUp }));
                                // A transcript still at 0 sends no layout of its own, so this layout confirms it.
                                setList((l) => (l.height === 0 && l.keyboardUp !== keyboardUp ? { height: 0, keyboardUp } : l));
                            }}
                        >
                            <Stack paddingX="gutter">
                                <PermissionPrompt
                                    {...permission}
                                    rearmRef={promptRearm}
                                    maxHeight={approvalMax}
                                    fit={approvalFit}
                                    keepClear={WAITING_ROW_HEIGHT}
                                />
                            </Stack>
                        </View>
                    ) : null}
                    <QueuedMessages items={queue.held} replying={busy} onRemove={queue.remove} onRetry={queue.retry} />
                    <Composer
                        value={queue.draft}
                        onChange={queue.setDraft}
                        onSend={send}
                        onStop={stop}
                        running={busy}
                        answering={!!question}
                        placeholder={placeholder}
                        disabledReason={disabledReason}
                    />
                </View>
            }
        >
            {messages.data && session.data && (messages.error ?? session.error) ? (
                <RefreshFailedNotice
                    error={messages.error ?? session.error}
                    onRetry={() => {
                        if (messages.error) void messages.refetch();
                        if (session.error) void session.refetch();
                    }}
                />
            ) : null}
            <View
                style={{ flex: 1, minHeight: 0 }}
                onLayout={(e) => setList({ height: Math.round(e.nativeEvent.layout.height), keyboardUp })}
                testID="chat-transcript-area"
            >
                {sessionFailure.failed ? (
                    <ErrorState title={describeError(sessionFailure.error, t)} onRetry={() => void session.refetch()} />
                ) : (
                    <MessageList
                        sessionId={sessionId}
                        fixShownBelowId={serverDownReplyId(tail)}
                        readOnly={!!retiredAgent}
                        continueShownId={tail && !tail.live && tail.canContinue ? tail.replyId : null}
                        live={
                            <LiveTail
                                sessionId={sessionId}
                                retiredAgent={retiredAgent}
                                local={session.data?.inference_remote === false}
                                onTryAgain={tryAgain}
                                onContinue={continueReply}
                            />
                        }
                    />
                )}
            </View>
            <DocumentViewHost sessionId={sessionId} />
        </Screen>
    );
}
