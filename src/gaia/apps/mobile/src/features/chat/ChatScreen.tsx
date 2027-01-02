// Copyright(C) 2026 Advanced Micro Devices, Inc. All rights reserved.
// SPDX-License-Identifier: MIT

import { connectCardProviders, hasConnectCard } from '@webui/utils/connectAccountCard.core';
import { connectCardAccounts } from '@webui/utils/connectCards';
import { isAuthRequiredMessage } from '@webui/utils/connectorRetry.core';
import { useQueryClient } from '@tanstack/react-query';
import { useCallback, useEffect, useLayoutEffect, useMemo, useRef, useState, type ComponentRef } from 'react';
import { AccessibilityInfo, TextInput, useWindowDimensions, View } from 'react-native';
import { LayoutAnimationConfig } from 'react-native-reanimated';

import { needsOutcome, nextToSend } from '@webui/utils/messageQueue';
import { FLAGSHIP_AGENT_ID } from '@webui/utils/newTask';

import { markTurn } from '@/features/audio/talkBack';
import { useChatReadAloud } from '@/features/audio/useChatReadAloud';
import { drawerDiag } from '@/features/diagnostics/drawerDiag';
import { GaiaConsentDeclinedError, type GaiaError } from '@/api/errors';
import { isStarting, modelMenuKeys, useAnswerQuestion, useChatStream, useContextUsage, useSystemStatus, usePermissionMode, useMessages, useRefreshTurnChanges, useSession } from '@/data';
import { FlagshipAgentBanner } from '@/features/banners/FlagshipAgentBanner';
import { NoticeArea } from '@/features/banners/NoticeArea';
import { ModelNotices } from '@/features/model/ModelNotices';
import { queueUnsent, RESTORE_SETTLE_MS, tryAgainOnce } from '@/features/composer/composerQueue';
import { AgentChip, Composer, ContextMeter, ContextWarning, PermissionChip, SessionFolderChip, SpendMeter, useAttachments, useComposerQueue, useFollowUpEvents, useResearch, useRunsOn, type ComposerOptions } from '@/features/composer';
import { cursorComesTo, takeCursor } from '@/features/composer/keepKeyboard';
import { QUEUE_ROOM, QueuedMessages, showsCards } from '@/features/composer/QueuedMessages';
import { DemoChips } from '@/features/demo/DemoChips';
import { DemoIntro } from '@/features/demo/DemoIntro';
import { FileScope } from '@/features/files';
import { describeErrorWith, describeHttpFailure, useT } from '@/i18n/useT';
import { useInDemo } from '@/state/demo';
import { isQuestionGone, questionCardData, resolveTypedAnswer } from '@/features/questions/questionLogic';
import { useUndecidedSends } from '@/state/undecidedSends';
import { ErrorState, Notice, Presence, SCROLL_FADE_WIDTH, Screen, Stack, Text, useTheme } from '@/ui';
import { useLargeText } from '@/ui/theme/a11y';
import { contentWidth } from '@/ui/tokens/space';
import { useReachToSend } from '@/features/setup/gateReach';
import { WaitsForPc } from '@/features/states/WaitsForPc';
import { useWaitsForPc } from '@/state/pcReach';
import { VoiceModal, voiceModeAvailable } from '@/features/voice/VoiceModal';

import { useAnswerComparison } from './compare/useAnswerComparison';
import { ConnectorRetry } from './ConnectorRetry';
import { isAgentNotGranted } from './GrantNote';
import { ChatHeader, type DocsPart } from './header';
import { ChatDocs } from './header/ChatDocs';
import { usePillFirstLine } from './header/DocsBar';
import { AMPLE_ROOM, docsRoom } from './header/docsRoom';
import { useKeyboardUp } from './header/useKeyboardUp';
import { type ApprovalFit, PermissionPrompt } from './permission/PermissionPrompt';
import { usePermissionPrompt } from './permission/usePermissionPrompt';
import { LiveTail, tailFor } from './messages/LiveTail';
import { MessageList } from './messages/MessageList';
import { RefreshFailedNotice } from './messages/RefreshFailedNotice';
import { useTranscript } from './messages/useTranscript';
import { registerOpenChat } from './sendToOpenChat';
import { OfflineNotice, SessionPanel } from './session-panel';
import { useSessionPanelStore } from './session-panel/panelStore';
import { useChatRecovery } from './useChatRecovery';
import { markReplyDone } from './eyes/replyDone';
import { serverDownReplyId } from './tailState';
import { DocumentViewHost } from './documents/DocumentView';
import { useTurnAnnouncer, useTurnEnd } from './useTurnAnnouncer';

const NO_MESSAGES: never[] = [];
/** A waiting approval card's cap until the transcript's space has been measured. */
export const APPROVAL_MAX_FRACTION = 0.4;
/** About one status row: the card leaves the transcript's "Waiting for you" showing when it can. */
const WAITING_ROW_HEIGHT = 56;
/** By when a layout caused by a card leaving has arrived. */
const CARD_GONE_MS = 100;

interface ChatScreenProps {
    sessionId: string;
    onManageDocuments?: () => void;
}

/** One chat. Another chat gets a page of its own, as on the desktop, and the old one goes at once: rows fading out would show its text over the new chat. */
export function ChatScreen(props: ChatScreenProps) {
    return (
        <LayoutAnimationConfig key={props.sessionId} skipExiting>
            {/* Not collapsable: the skipped exits hang on this view. */}
            <View collapsable={false} style={{ flex: 1 }}>
                <Chat {...props} />
            </View>
        </LayoutAnimationConfig>
    );
}

function Chat({ sessionId, onManageDocuments }: ChatScreenProps) {
    const t = useT();
    const { width: windowWidth, height: windowHeight } = useWindowDimensions();
    const session = useSession(sessionId);
    const messages = useMessages(sessionId);
    const stream = useChatStream(sessionId);
    const queue = useComposerQueue(sessionId);
    const attachments = useAttachments(sessionId);
    const research = useResearch(sessionId);
    const permissionMode = usePermissionMode(sessionId);
    const queryClient = useQueryClient();
    const permission = usePermissionPrompt(sessionId);
    const promptRearm = useRef<(() => void) | null>(null);
    // The card may take the space between the header and the composer, from heights that don't change with the card's own:
    // a cap made from the card's height would change with every layout it causes. It leaves the transcript a point, so a
    // transcript at 0 means the footer overflowed.
    const [composerMin, setComposerMin] = useState(0);
    const [space, setSpace] = useState({ roomGave: 0, room: 0, above: 0, below: 0, undo: 0, notices: 0, intro: 0, chips: 0, title: 0, body: -1, bodyGave: 0, docsCount: 0, docsPills: 0, docsPill: 0, docsNext: 0, docsError: 0 });
    const spaceIs = (part: keyof typeof space, height: number) => setSpace((s) => (s[part] === height ? s : { ...s, [part]: height }));
    const onDocsHeight = useCallback((part: DocsPart, height: number) => {
        const key = ({ count: 'docsCount', pills: 'docsPills', pill: 'docsPill', next: 'docsNext' } as const)[part];
        setSpace((s) => (s[key] === height ? s : { ...s, [key]: height }));
    }, []);
    const onDocsErrorHeight = useCallback((height: number) => setSpace((s) => (s.docsError === height ? s : { ...s, docsError: height })), []);
    const onChipsHeight = useCallback((height: number) => setSpace((s) => (s.chips === height ? s : { ...s, chips: height })), []);
    // Each measurement keeps the keyboard state it was taken in: one from before the keyboard moved is only a guess.
    const keyboardUp = useKeyboardUp();
    const [list, setList] = useState({ height: -1, keyboardUp: false });
    const [card, setCard] = useState({ id: '', height: 0, keyboardUp: false });
    const cardMeasured = !!permission && card.id === permission.prompt.id;
    const fresh = cardMeasured && card.keyboardUp === keyboardUp && list.keyboardUp === keyboardUp;
    // The card decides on the full-screen page only from a measured cap, never the first guess.
    const approvalFit: ApprovalFit = fresh && list.height > 0 && space.room > 0 ? 'measured' : fresh && list.height === 0 ? 'short' : 'guess';
    const queueRoom = showsCards(queue.held) ? QUEUE_ROOM : 0;
    // On a phone, or at large text, the documents sit in the part of the page that gives way to the message box, and scroll there.
    const theme = useTheme();
    const largeText = useLargeText();
    const pillFirstLine = usePillFirstLine();
    const docsInBody = largeText || windowWidth <= contentWidth.reading;
    const listed = docsInBody && space.docsPills > 0;
    const aroundDocs = theme.space.xs * 2;
    const countRoom = space.docsCount > 0 ? space.docsCount + theme.space.xs : 0;
    // A further pill needs room for the fade that says it is there.
    const onePill = space.docsPill + (space.docsPills > space.docsPill + 1 ? SCROLL_FADE_WIDTH : 0);
    const docs = listed ? aroundDocs + countRoom + space.docsPills : 0;
    // The demo's note, or the documents, outrank the title and the chips while they don't all fit. Counted as if they
    // were still there, so hiding them never brings them back.
    const demo = useInDemo();
    const [aside, setAside] = useState({ title: false, chips: false, composer: false, docs: AMPLE_ROOM });
    const needed =
        space.intro + docs + space.below + space.undo + queueRoom + (aside.title ? space.title : 0) + (aside.chips ? space.above + space.chips : Math.max(space.above, space.chips));
    const noteCrowded = space.intro > 0 && space.room > 0 && needed > space.room;
    // At large text the title has a line of its own, and nothing is decided before its height is known.
    // What had stepped aside or was capped stays so until a card is gone: the card gets the room, not them.
    const held = !!permission;
    const measured = listed && !held && space.docsPill > 0 && space.body >= 0 && (!largeText || space.title > 0);
    const docsFit = measured
        ? docsRoom(
              {
                  body: space.body,
                  gave: space.bodyGave,
                  title: space.title,
                  intro: space.intro,
                  count: space.docsCount,
                  pills: space.docsPills,
                  pill: space.docsPill,
                  next: space.docsNext,
                  readable: pillFirstLine,
                  below: largeText ? theme.space.md : theme.space.sm,
                  around: aroundDocs,
                  gap: theme.space.xs,
                  fade: SCROLL_FADE_WIDTH,
                  slack: theme.space.sm,
              },
              keyboardUp,
              aside.docs,
          )
        : held
          ? aside.docs
          : AMPLE_ROOM;
    // The message box with a file showing outranks the title.
    const composerCrowded = held
        ? aside.composer
        : space.title > 0 && composerMin > 0 && space.room > 0 && space.room - space.roomGave - space.notices - space.undo - queueRoom < composerMin + (aside.composer ? theme.space.sm : 0);
    const titleAway = held ? aside.title : noteCrowded || docsFit.titleAway || composerCrowded;
    const chipsAway = held ? aside.chips : noteCrowded || docsFit.misses;
    // The whole fit is kept, its cap and space too: it is what a card holds.
    if (titleAway !== aside.title || chipsAway !== aside.chips || composerCrowded !== aside.composer || (Object.keys(AMPLE_ROOM).concat('maxHeight') as (keyof typeof docsFit)[]).some((k) => docsFit[k] !== aside.docs[k])) {
        setAside({ title: titleAway, chips: chipsAway, composer: composerCrowded, docs: docsFit });
    }
    // At normal text the title shares the buttons' row, so only the demo's note takes it away.
    // Under the keyboard at large text, the title would push the card's buttons off the screen.
    const titleForCard = held && keyboardUp && docsInBody && largeText;
    const titleAside = demo || (docsInBody && largeText) ? (titleForCard || aside.title) && (space.intro > 0 || space.title > 0) : undefined;
    // What the footer leaves with no card in it: the demo's note, the documents, the transcript and a card share it.
    const free = space.room > 0 ? space.room - docs - (listed ? docsFit.gap : 0) - (docsInBody ? space.docsError : 0) - space.above - space.below - space.undo - queueRoom : undefined;
    const approvalMax = free !== undefined ? Math.floor(free - space.intro) - 1 : Math.round(windowHeight * APPROVAL_MAX_FRACTION);
    // No layout follows a card that took nothing from the body: what was last laid out under it is the body then.
    const underCard = useRef<{ body: number; bodyGave: number } | null>(null);
    useEffect(() => {
        if (held) return undefined;
        const later = setTimeout(() => {
            const last = underCard.current;
            underCard.current = null;
            if (last) setSpace((s) => ({ ...s, ...last }));
        }, CARD_GONE_MS);
        return () => clearTimeout(later);
    }, [held]);
    const answer = useAnswerQuestion();
    const followUps = useFollowUpEvents(sessionId, stream.events);
    const [actionError, setActionError] = useState<{ text: string; detail?: string } | null>(null);
    const [panelOpen, setPanelOpen] = useState(false);
    const [voiceOpen, setVoiceOpen] = useState(false);
    const composerInput = useRef<ComponentRef<typeof TextInput>>(null);
    // The box appears with the cursor in it, so the keyboard never has a reason to close; asking for it later can be too late.
    const [startFocused] = useState(() => cursorComesTo(sessionId));
    useLayoutEffect(() => {
        if (takeCursor(sessionId)) composerInput.current?.focus();
    }, [sessionId]);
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
    const saved = messages.data?.messages ?? NO_MESSAGES;
    const undecided = useUndecidedSends(sessionId);
    const hasChat = !!messages.data || undecided.length > 0;
    const refreshError = hasChat ? (messages.error ?? session.error) : null;
    useChatReadAloud(sessionId, stream, saved);
    useTurnAnnouncer(stream, saved);
    const refreshChanges = useRefreshTurnChanges(sessionId);
    useTurnEnd(busy, () => {
        void refreshChanges();
        markReplyDone();
    });

    // A chat made by a retired agent can be read but not continued.
    const retiredAgent = session.data?.agent_type && session.data.agent_type !== FLAGSHIP_AGENT_ID ? session.data.agent_type : null;
    // Until the chat's agent is known, nothing in it may be deleted to be asked again.
    const sessionLoading = !session.data;
    // Nothing of this chat is on the phone yet; it opens by itself once the PC answers.
    const pcAway = useWaitsForPc();
    const waitsForPc = pcAway && undecided.length === 0 && (!session.data || !messages.data);

    const shown = useTranscript(sessionId, saved);
    const tail = tailFor(shown, stream, retiredAgent);
    const lastReply = shown.filter((m) => m.role !== 'system').at(-1);
    const connectProviders = connectCardProviders(lastReply);
    const connectAccounts = connectCardAccounts(lastReply);
    // A Connect card names its connectors outright; a reply with only its wording is read for them.
    const connectorError =
        !busy &&
        !sessionLoading &&
        !retiredAgent &&
        lastReply?.role === 'assistant' &&
        !isAgentNotGranted(lastReply.content) &&
        (hasConnectCard(lastReply) ? connectProviders.length > 0 : isAuthRequiredMessage(lastReply.content))
            ? lastReply
            : null;

    const question = stream.pendingQuestion && !stream.pendingQuestion.sensitive ? stream.pendingQuestion : null;
    const steerable = stream.status === 'streaming' && !followUps.unavailable;

    // A fresh status read means the PC answers again, so a restore that was waiting on it retries.
    const { data: systemStatus, dataUpdatedAt: pcAnsweredAt, isPending: statusUnread } = useSystemStatus();
    const starting = isStarting(systemStatus);
    // Sending now could only fail, or arrive without the phone hearing of it.
    const away = useReachToSend() !== 'answered';
    const waits = starting || away;
    // Messages typed while GAIA starts, the PC can't be reached or a reply runs go out one by one after it; after Stop they return to the box.
    // Not yet read is not "started", so what waits stays; a failed read lets it try and say why it can't.
    const nextUp = !statusUnread && !waits && !queue.returning && undecided.length === 0 && (nextToSend(queue.held) !== undefined || needsOutcome(queue.held));
    const sendable = nextUp && !queue.busyRetry;
    const { flush, restore, returning, notSent } = queue;
    // Between two queued messages the chat is idle for a moment; to the person it is still working through them.
    const draining = nextUp && !comparing;
    const working = busy || draining;
    useEffect(() => {
        if (notSent) AccessibilityInfo.announceForAccessibility(t('mobileApp.cloudConsent.voiceNotSent'));
    }, [notSent, t]);
    const { refresh } = useChatRecovery(sessionId, pcAnsweredAt);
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
                if (err instanceof GaiaConsentDeclinedError) {
                    setActionError({ text: t('queue.notSentBare') });
                    return;
                }
                const failed = describeHttpFailure(err, t);
                setActionError(
                    failed.detail
                        ? { text: t('mobileApp.composer.answerFailedShort'), detail: failed.detail }
                        : { text: t.compose((say) => say('composer.answerFailed', { error: describeErrorWith(err, say) })) },
                );
            });
        return true;
    };

    const keepUnsent = (text: string, error?: GaiaError, replaceFrom?: number) => queueUnsent(sessionId, text, error, replaceFrom);

    const send = (message: string, info?: { dictated: boolean }): boolean | void => {
        setActionError(null);
        if (retiredAgent) {
            setActionError({ text: t('chat.retiredSend', { agent: retiredAgent }) });
            return false;
        }
        if (question) return answerQuestion(message, question);
        if (waits) queue.holdForStart(message);
        else if (hold || draining) queue.hold(message);
        else {
            markTurn(sessionId, info?.dictated === true);
            // `false` keeps the text in the box.
            if (stream.send(message, keepUnsent) === false) return false;
        }
    };
    const sendRef = useRef(send);
    useEffect(() => {
        sendRef.current = send;
    });
    useEffect(() => registerOpenChat((text) => void sendRef.current(text)), []);

    const tryAgain = (replyId: number | null) => {
        if (sessionLoading) {
            setActionError({ text: t('mobileApp.chat.stillLoading') });
            return;
        }
        setActionError(null);
        tryAgainOnce(sessionId, (keep) => stream.retry(replyId, keep)).catch((err: unknown) => setActionError(describeHttpFailure(err, t)));
    };
    const continueReply = () => {
        setActionError(null);
        stream.send(t('msg.continuePrompt'), keepUnsent);
    };
    // The live tail takes these once: it must not change with every render, or it would re-render the whole transcript.
    const tryAgainRef = useRef(tryAgain);
    const continueRef = useRef(continueReply);
    useEffect(() => {
        tryAgainRef.current = tryAgain;
        continueRef.current = continueReply;
    });
    const onTryAgain = useCallback((replyId: number | null) => tryAgainRef.current(replyId), []);
    const onContinue = useCallback(() => continueRef.current(), []);
    const local = session.data?.inference_remote === false;
    const live = useMemo(
        () => <LiveTail sessionId={sessionId} retiredAgent={retiredAgent} local={local} onTryAgain={onTryAgain} onContinue={onContinue} />,
        [sessionId, retiredAgent, local, onTryAgain, onContinue],
    );

    const placeholder = question
        ? t('composer.answerQuestion')
        : working
          ? t('composer.queueNext')
          : research.placeholder
            ? research.placeholder
            : saved.length > 0 || tail
              ? t('composer.reply')
              : undefined;
    const sessionFailure = describeHttpFailure(session.error, t);
    const disabledReason = retiredAgent ? t('chat.retiredReadOnly', { agent: retiredAgent }) : undefined;
    const runsOn = useRunsOn({ sessionId, turnRunning: busy });
    const composerOptions: ComposerOptions = {
        research: { ...research.option, unavailable: disabledReason },
        internet: { kind: 'chat', sessionId, onDetails: showEnvironment },
        runsOn: runsOn.option,
    };

    return (
        <FileScope sessionId={sessionId}>
        <Screen
            keyboard="avoid"
            footerBleed
            onRoom={(room) => {
                const roomGave = titleAside ? space.title : 0;
                setSpace((s) => (s.room === room && s.roomGave === roomGave ? s : { ...s, room, roomGave }));
            }}
            header={
                <ChatHeader
                    sessionId={sessionId}
                    onOpenSessionPanel={() => setPanelOpen(true)}
                    onManageDocuments={onManageDocuments}
                    titleAside={titleAside}
                    onTitleHeight={(height) => spaceIs('title', height)}
                    docsElsewhere={docsInBody}
                />
            }
            footer={
                // Pinned to the bottom: anything here changing height moves the approval card, so its taps wait again.
                <View
                    testID="chat-footer"
                    style={{ flexShrink: 1, minHeight: 0 }}
                    onLayout={(e) => {
                        drawerDiag('footer-layout', { h: e.nativeEvent.layout.height });
                        promptRearm.current?.();
                    }}
                >
                    {/* Gives way to the box; not beside a card, which is sized from this height. */}
                    <View onLayout={(e) => spaceIs('above', e.nativeEvent.layout.height)} style={{ flexShrink: permission ? 0 : 1, minHeight: 0 }} testID="chat-footer-above">
                        <NoticeArea room={space.room}>
                            <FlagshipAgentBanner />
                            <Stack paddingX="lg" gap="sm">
                                <ModelNotices />
                            </Stack>
                            <Presence show={!!actionError} kind="height">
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
                            </Presence>
                            <Presence show={!!connectorError} kind="height">
                                {connectorError ? <ConnectorRetry content={connectorError.content} providers={connectProviders} accounts={connectAccounts} onRetry={() => tryAgain(connectorError.id)} /> : null}
                            </Presence>
                        </NoticeArea>
                        <DemoChips sessionId={sessionId} busy={hold} onSend={(message) => void send(message)} aside={aside.chips} onHeight={onChipsHeight} />
                    </View>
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
                        replying={busy || (draining && !queue.busyRetry)}
                        starting={waits}
                        busyRetry={queue.busyRetry}
                        onRemove={queue.remove}
                        onEdit={!retiredAgent && !queue.returning ? (id) => { queue.edit(id); composerInput.current?.focus(); } : undefined}
                        onRestore={queue.reinsert}
                        onRetry={queue.retry}
                        maxHeight={permission ? QUEUE_ROOM : undefined}
                        onUndoHeight={(height) => spaceIs('undo', height)}
                        onSteer={steerable && !queue.returning ? queue.steer : undefined}
                    />
                    <View onLayout={(e) => spaceIs('below', e.nativeEvent.layout.height)} testID="chat-footer-below">
                        <View onLayout={(e) => spaceIs('notices', e.nativeEvent.layout.height)}>
                            <Presence show={notSent && !busy} kind="height">
                                <Stack paddingX="lg" paddingY="xs">
                                    <Text role="label" tone="secondary" testID="consent-not-sent">
                                        {t('mobileApp.cloudConsent.voiceNotSent')}
                                    </Text>
                                </Stack>
                            </Presence>
                            <OfflineNotice sessionId={sessionId} live={busy} />
                            <ContextWarning usage={context.usage} sessionId={sessionId} />
                        </View>
                        <Composer
                            value={queue.draft}
                            onChange={queue.setDraft}
                            onSend={send}
                            starting={starting && !away}
                            onStop={stop}
                            // The box leaves at least one whole document above it.
                            room={space.room > 0 ? space.room - (listed ? Math.min(docs, aroundDocs + onePill) : 0) - space.above - space.undo - space.notices - queueRoom : undefined}
                            running={working}
                            cardWaiting={permission ? (keyboardUp ? 'keyboard' : 'open') : undefined}
                            onMinHeight={setComposerMin}
                            attachments={attachments}
                            wrap={research.wrap}
                            prepare={research.prepare}
                            options={composerOptions}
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
                                </>
                            }
                            answering={!!question}
                            placeholder={placeholder}
                            disabledReason={disabledReason}
                            inputRef={composerInput}
                            startFocused={startFocused}
                            onVoice={voiceModeAvailable && !retiredAgent ? () => setVoiceOpen(true) : undefined}
                            rightControls={
                                <>
                                    <SpendMeter sessionId={sessionId} busy={busy} />
                                    <ContextMeter usage={context.usage} onDetails={() => setPanelOpen(true)} onChangeSize={changeContextSize} />
                                    <SessionFolderChip sessionId={sessionId} live={busy} onOpen={showEnvironment} />
                                    <AgentChip />
                                </>
                            }
                        />
                    </View>
                </View>
            }
        >
            <View
                style={{ flex: 1, minHeight: 0 }}
                onLayout={(e) => {
                    const body = Math.round(e.nativeEvent.layout.height);
                    const bodyGave = (titleAside ? space.title : 0) + (aside.chips ? space.chips : 0);
                    // A card squeezes the body: kept aside, so the next card isn't decided on that.
                    underCard.current = permission ? { body, bodyGave } : null;
                    if (permission) return;
                    setSpace((s) => (s.body === body && s.bodyGave === bodyGave ? s : { ...s, body, bodyGave }));
                }}
                testID="chat-body"
            >
                {docsInBody ? (
                    <ChatDocs sessionId={sessionId} onManage={onManageDocuments} aside={docsFit.countAway} oneLine={docsFit.oneLine} maxHeight={docsFit.maxHeight} gapBelow={docsFit.gap} onHeight={onDocsHeight} onErrorHeight={onDocsErrorHeight} />
                ) : null}
                {/* In the body, not the header, so a tall note never pushes the message box off the screen. */}
                <DemoIntro onHeight={(height) => spaceIs('intro', height)} />
                <View
                    style={{ flex: 1, minHeight: 0 }}
                    onLayout={(e) => {
                        drawerDiag('transcript-layout', { h: e.nativeEvent.layout.height, keyboardUp });
                        setList({ height: Math.round(e.nativeEvent.layout.height), keyboardUp });
                    }}
                    testID="chat-transcript-area"
                >
                    <Presence show={!!refreshError && !away} kind="height">
                        {refreshError && !away ? <RefreshFailedNotice error={refreshError} onRetry={refresh} /> : null}
                    </Presence>
                    {waitsForPc ? (
                        <Presence show style={{ flex: 1 }}>
                            <WaitsForPc message="mobileApp.unreachable.chat" fill />
                        </Presence>
                    ) : session.isError && !session.data && !hasChat ? (
                        <ErrorState title={sessionFailure.text} detail={sessionFailure.detail} onRetry={() => void session.refetch()} />
                    ) : (
                        <MessageList
                            sessionId={sessionId}
                            readOnly={!!retiredAgent}
                            sessionLoading={sessionLoading}
                            fixShownBelowId={serverDownReplyId(tail)}
                            continueShownId={tail && !tail.live && tail.canContinue ? tail.replyId : null}
                            live={live}
                            waiting={starting && queue.held.length > 0}
                            underDocs={listed && !keyboardUp}
                        />
                    )}
                </View>
            </View>
            <SessionPanel sessionId={sessionId} open={panelOpen} onClose={() => setPanelOpen(false)} />
            <DocumentViewHost sessionId={sessionId} />
            <VoiceModal chatId={sessionId} open={voiceOpen} onClose={() => setVoiceOpen(false)} composer={composerInput} />
            {runsOn.sheet}
        </Screen>
        </FileScope>
    );
}
