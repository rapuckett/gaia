// Copyright(C) 2026 Advanced Micro Devices, Inc. All rights reserved.
// SPDX-License-Identifier: MIT

import { connectCardProviders, hasConnectCard } from '@webui/utils/connectAccountCard.core';
import { connectCardAccounts } from '@webui/utils/connectCards';
import { isAuthRequiredMessage } from '@webui/utils/connectorRetry.core';
import { useQueryClient } from '@tanstack/react-query';
import { useEffect, useRef, useState, type ComponentRef } from 'react';
import { TextInput, useWindowDimensions, View } from 'react-native';

import { needsOutcome, nextToSend } from '@webui/utils/messageQueue';
import { FLAGSHIP_AGENT_ID } from '@webui/utils/newTask';
import { MAX_STREAM_RECONNECTS } from '@webui/utils/streamErrors.core';

import { useChatReadAloud } from '@/features/audio/useChatReadAloud';
import { modelMenuKeys, useAnswerQuestion, useChatStream, useContextUsage, useSystemStatus, usePermissionMode, useMessages, useRefreshTurnChanges, useSession } from '@/data';
import type { QueuedPick } from '@/features/composer/RunModeMenu';
import { FlagshipAgentBanner } from '@/features/banners/FlagshipAgentBanner';
import { ModelRestoreNotice } from '@/features/model/ModelRestoreNotice';
import { RESTORE_SETTLE_MS } from '@/features/composer/composerQueue';
import { AgentChip, Composer, ContextMeter, ContextWarning, PermissionChip, RunModeChip, SessionFolderChip, ResearchChip, SpendMeter, useAttachments, useComposerQueue, useFollowUpEvents, useResearch } from '@/features/composer';
import { QueuedMessages } from '@/features/composer/QueuedMessages';
import { FileScope } from '@/features/files';
import { describeErrorWith, describeHttpFailure, useT } from '@/i18n/useT';
import { isQuestionGone, questionCardData, resolveTypedAnswer } from '@/features/questions/questionLogic';
import { ErrorState, Notice, Screen, Stack } from '@/ui';
import { VoiceModal, voiceModeAvailable } from '@/features/voice/VoiceModal';

import { useAnswerComparison } from './compare/useAnswerComparison';
import { ChatPrompts } from './ChatPrompts';
import { ConnectorRetry } from './ConnectorRetry';
import { isAgentNotGranted } from './GrantNote';
import { HistoryNotice, historyNoticeText } from './HistoryNotice';
import { ChatHeader } from './header';
import { useKeyboardUp } from './header/useKeyboardUp';
import { type ApprovalFit, PermissionPrompt } from './permission/PermissionPrompt';
import { usePermissionPrompt } from './permission/usePermissionPrompt';
import { liveStatusLine } from './liveStatus';
import { MessageList } from './messages/MessageList';
import { ownsTryAgain, TailIssues } from './ReplyErrors';
import { registerOpenChat } from './sendToOpenChat';
import { OfflineNotice, SessionPanel } from './session-panel';
import { useSessionPanelStore } from './session-panel/panelStore';
import { markReplyDone } from './eyes/replyDone';
import { buildTail, serverDownReplyId } from './tailState';
import { DocumentViewHost } from './documents/DocumentView';
import { TurnTail } from './TurnTail';
import { useTurnAnnouncer, useTurnEnd } from './useTurnAnnouncer';

const NO_MESSAGES: never[] = [];
/** A waiting approval card's cap until the transcript's space has been measured. */
export const APPROVAL_MAX_FRACTION = 0.4;
/** About one status row: the card leaves the transcript's "Waiting for you" showing when it can. */
const WAITING_ROW_HEIGHT = 56;

export function ChatScreen({ sessionId, onManageDocuments, initialQueuedModel }: { sessionId: string; onManageDocuments?: () => void; initialQueuedModel?: QueuedPick }) {
    const t = useT();
    const { height: windowHeight } = useWindowDimensions();
    const session = useSession(sessionId);
    const messages = useMessages(sessionId);
    const stream = useChatStream(sessionId);
    const queue = useComposerQueue(sessionId);
    const attachments = useAttachments();
    const research = useResearch(sessionId);
    const permissionMode = usePermissionMode(sessionId);
    const queryClient = useQueryClient();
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
    const followUps = useFollowUpEvents(sessionId, stream.events);
    const [actionError, setActionError] = useState<{ text: string; detail?: string } | null>(null);
    const [panelOpen, setPanelOpen] = useState(false);
    const [voiceOpen, setVoiceOpen] = useState(false);
    const composerInput = useRef<ComponentRef<typeof TextInput>>(null);
    const showEnvironment = () => setPanelOpen(true);
    const revealPanelSection = useSessionPanelStore((s) => s.reveal);
    const changeContextSize = () => {
        revealPanelSection('context');
        setPanelOpen(true);
    };
    const busy = stream.status !== 'idle';
    // A comparison waiting on its model holds new messages like a running reply does.
    const { comparing } = useAnswerComparison(sessionId);
    const hold = busy || comparing;
    const context = useContextUsage(sessionId, stream.events, busy);
    const historyNotice = historyNoticeText(stream.events);
    const saved = messages.data?.messages ?? NO_MESSAGES;
    useChatReadAloud(sessionId, stream, saved);
    useTurnAnnouncer(stream, saved);
    const refreshChanges = useRefreshTurnChanges(sessionId);
    useTurnEnd(busy, () => {
        void refreshChanges();
        markReplyDone();
    });

    // A chat made by a retired agent can be read but not continued.
    const retiredAgent = session.data?.agent_type && session.data.agent_type !== FLAGSHIP_AGENT_ID ? session.data.agent_type : null;

    const builtTail = buildTail(saved, stream);
    const tail = builtTail && retiredAgent ? { ...builtTail, canTryAgain: false, canContinue: false } : builtTail;
    const lastReply = saved.filter((m) => m.role !== 'system').at(-1);
    // A failed saved reply carries its own Try again, so the tail leaves it out.
    const replyHasTryAgain =
        !!tail && !tail.live && tail.replyId !== null && lastReply?.id === tail.replyId &&
        ownsTryAgain(lastReply, { fixShownBelow: serverDownReplyId(tail) === lastReply.id, latest: true, busy: hold, readOnly: !!retiredAgent });
    const connectProviders = connectCardProviders(lastReply);
    const connectAccounts = connectCardAccounts(lastReply);
    // A Connect card names its connectors outright; a reply with only its wording is read for them.
    const connectorError =
        !busy &&
        !retiredAgent &&
        lastReply?.role === 'assistant' &&
        !isAgentNotGranted(lastReply.content) &&
        (hasConnectCard(lastReply) ? connectProviders.length > 0 : isAuthRequiredMessage(lastReply.content))
            ? lastReply
            : null;
    const line = stream.reconnecting
        ? t('live.reconnectingStream', { attempt: stream.reconnecting, max: MAX_STREAM_RECONNECTS })
        : liveStatusLine(
              stream.events,
              { waitingOnPerson: !!stream.pendingPermission || !!stream.pendingQuestion, answering: stream.liveText !== '' },
              t,
          );

    const question = stream.pendingQuestion && !stream.pendingQuestion.sensitive ? stream.pendingQuestion : null;
    const steerable = stream.status === 'streaming' && !followUps.unavailable;

    // Messages typed while a reply runs go out one by one once it ends; after Stop they return to the box.
    const sendable = !queue.returning && !queue.busyRetry && (nextToSend(queue.held) !== undefined || needsOutcome(queue.held));
    const { flush, restore, returning } = queue;
    // A fresh status read means the PC answers again, so a restore that was waiting on it retries.
    const { dataUpdatedAt: pcAnsweredAt } = useSystemStatus();
    const [restoreTick, setRestoreTick] = useState(0);
    useEffect(() => {
        if (hold) return;
        if (returning) {
            let retry: ReturnType<typeof setTimeout> | undefined;
            void restore().then((result) => {
                if (result === 'failed') setActionError({ text: t('queue.restoreDraftFailed') });
                if (result === 'waiting') retry = setTimeout(() => setRestoreTick((n) => n + 1), RESTORE_SETTLE_MS / 3);
            });
            return () => clearTimeout(retry);
        }
        if (sendable) void flush(sessionId);
    }, [hold, sendable, returning, queue.held, flush, restore, sessionId, t, pcAnsweredAt, restoreTick]);

    const stop = () => {
        if (!queue.markStopped()) setActionError({ text: t('queue.stopNotSaved') });
        stream.stop();
    };

    const answerQuestion = (message: string, asked: NonNullable<typeof question>): boolean => {
        const data = questionCardData(sessionId, asked);
        const resolved = data && resolveTypedAnswer(message, data);
        if (!resolved) {
            setActionError({ text: t('composer.pickAnOption') });
            return false;
        }
        answer
            .mutateAsync({ session_id: sessionId, request_id: asked.request_id, value: resolved.value, display: message })
            .catch((err: unknown) => {
                // Back in the box, so nothing typed is lost; an expired question says so in its card.
                queue.setDraft((prev) => (prev.trim() ? `${message}\n\n${prev}` : message));
                if (isQuestionGone(err)) return;
                const failed = describeHttpFailure(err, t);
                setActionError(
                    failed.detail
                        ? { text: t('mobileApp.composer.answerFailedShort'), detail: failed.detail }
                        : { text: t.compose((say) => say('composer.answerFailed', { error: describeErrorWith(err, say) })) },
                );
            });
        return true;
    };

    const send = (message: string): boolean | void => {
        setActionError(null);
        if (retiredAgent) {
            setActionError({ text: t('chat.retiredSend', { agent: retiredAgent }) });
            return false;
        }
        if (question) return answerQuestion(message, question);
        if (hold) queue.hold(message);
        else stream.send(message);
    };
    const sendRef = useRef(send);
    useEffect(() => {
        sendRef.current = send;
    });
    useEffect(() => registerOpenChat((text) => void sendRef.current(text)), []);

    const tryAgain = (replyId: number | null) => {
        setActionError(null);
        stream.retry(replyId).catch((err: unknown) => setActionError(describeHttpFailure(err, t)));
    };
    const continueReply = () => {
        setActionError(null);
        stream.send(t('msg.continuePrompt'));
    };

    const placeholder = question
        ? t('composer.answerQuestion')
        : busy
          ? t('composer.queueNext')
          : research.placeholder
            ? research.placeholder
            : saved.length > 0 || tail
              ? t('composer.reply')
              : undefined;
    const sessionFailure = describeHttpFailure(session.error, t);
    const disabledReason = retiredAgent ? t('chat.retiredReadOnly', { agent: retiredAgent }) : undefined;

    return (
        <FileScope sessionId={sessionId}>
        <Screen
            keyboard="avoid"
            footerBleed
            header={<ChatHeader sessionId={sessionId} onOpenSessionPanel={() => setPanelOpen(true)} onManageDocuments={onManageDocuments} />}
            footer={
                // Pinned to the bottom: anything here changing height moves the approval card, so its taps wait again.
                <View testID="chat-footer" onLayout={() => promptRearm.current?.()}>
                    <FlagshipAgentBanner />
                    <ModelRestoreNotice />
                    {actionError ? (
                        <Stack paddingX="lg">
                            <Notice
                                tone="danger"
                                message={actionError.text}
                                detail={actionError.detail}
                                action={{ label: t('chat.dismissError'), onPress: () => setActionError(null) }}
                                testID="action-error"
                            />
                        </Stack>
                    ) : null}
                    {connectorError ? <ConnectorRetry content={connectorError.content} providers={connectProviders} accounts={connectAccounts} onRetry={() => tryAgain(connectorError.id)} /> : null}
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
                                    key={permission.prompt.id}
                                    {...permission}
                                    fullAccessPending={permissionMode.mode === 'full_access'}
                                    autoPending={permissionMode.mode === 'auto'}
                                    rearmRef={promptRearm}
                                    maxHeight={approvalMax}
                                    fit={approvalFit}
                                    keepClear={WAITING_ROW_HEIGHT}
                                />
                            </Stack>
                        </View>
                    ) : null}
                    <QueuedMessages
                        items={queue.held}
                        replying={busy}
                        busyRetry={queue.busyRetry}
                        onRemove={queue.remove}
                        onRetry={queue.retry}
                        onSteer={steerable && !queue.returning ? queue.steer : undefined}
                    />
                    <OfflineNotice sessionId={sessionId} live={busy} />
                    <ContextWarning usage={context.usage} sessionId={sessionId} />
                    <Composer
                        value={queue.draft}
                        onChange={queue.setDraft}
                        onSend={send}
                        onStop={stop}
                        running={busy}
                        attachments={attachments}
                        wrap={research.wrap}
                        prepare={research.prepare}
                        leftControls={
                            <>
                                <PermissionChip
                                    mode={permissionMode.mode ?? null}
                                    readFailed={permissionMode.readFailed}
                                    commandsAsk={permissionMode.commandsAsk}
                                    onChange={(mode) => permissionMode.set.mutateAsync(mode)}
                                    onReread={() => queryClient.refetchQueries({ queryKey: modelMenuKeys.permissions(sessionId) }, { throwOnError: true })}
                                    promptWaiting={!!permission}
                                    disabled={!!retiredAgent}
                                />
                                <ResearchChip sessionId={sessionId} disabled={!!retiredAgent} />
                            </>
                        }
                        answering={!!question}
                        placeholder={placeholder}
                        disabledReason={disabledReason}
                        inputRef={composerInput}
                        onVoice={voiceModeAvailable && !retiredAgent ? () => setVoiceOpen(true) : undefined}
                        rightControls={
                            <>
                                <SpendMeter sessionId={sessionId} busy={busy} />
                                <ContextMeter usage={context.usage} onDetails={() => setPanelOpen(true)} onChangeSize={changeContextSize} />
                                <SessionFolderChip sessionId={sessionId} live={busy} onOpen={showEnvironment} />
                                <AgentChip />
                                <RunModeChip sessionId={sessionId} turnRunning={busy} initialQueued={initialQueuedModel} />
                            </>
                        }
                    />
                </View>
            }
        >
            <View style={{ flex: 1, minHeight: 0 }} onLayout={(e) => setList({ height: Math.round(e.nativeEvent.layout.height), keyboardUp })} testID="chat-transcript-area">
                {session.isError ? (
                    <ErrorState title={sessionFailure.text} detail={sessionFailure.detail} onRetry={() => void session.refetch()} />
                ) : (
                    <MessageList
                        sessionId={sessionId}
                        readOnly={!!retiredAgent}
                        fixShownBelowId={serverDownReplyId(tail)}
                        continueShownId={tail && !tail.live && tail.canContinue ? tail.replyId : null}
                        live={
                            <>
                                {historyNotice ? <HistoryNotice text={historyNotice} /> : null}
                                {tail ? (
                                    <TurnTail
                                        sessionId={sessionId}
                                        tail={replyHasTryAgain ? { ...tail, canTryAgain: false } : tail}
                                        line={line}
                                        awaitingUser={!!stream.pendingPermission || !!stream.pendingQuestion}
                                        onTryAgain={() => tryAgain(tail.replyId)}
                                        onContinue={continueReply}
                                    />
                                ) : null}
                                {tail ? <TailIssues tail={tail} local={session.data?.inference_remote === false} /> : null}
                                <ChatPrompts sessionId={sessionId} question={stream.pendingQuestion} confirmation={stream.pendingConfirmation} />
                            </>
                        }
                    />
                )}
            </View>
            <SessionPanel sessionId={sessionId} open={panelOpen} onClose={() => setPanelOpen(false)} />
            <DocumentViewHost sessionId={sessionId} />
            <VoiceModal chatId={sessionId} open={voiceOpen} onClose={() => setVoiceOpen(false)} composer={composerInput} />
        </Screen>
        </FileScope>
    );
}
