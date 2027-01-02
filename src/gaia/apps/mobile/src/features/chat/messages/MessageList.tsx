// Copyright(C) 2026 Advanced Micro Devices, Inc. All rights reserved.
// SPDX-License-Identifier: MIT

import { memo, useCallback, useEffect, useMemo, useRef, useState, type ReactNode } from 'react';

import { Platform, StyleSheet, useWindowDimensions, View, type NativeScrollEvent, type NativeSyntheticEvent } from 'react-native';

import { latencyByMessage } from '@webui/utils/answerStats.core';
import { parseScheduleRunMarker } from '@webui/utils/scheduleRun.core';

import type { Message } from '@/api/client.types';
import { GaiaError } from '@/api/errors';
import { findSaved, useChatActions, useMessages } from '@/data';
import { queueUnsent, tryAgainOnce } from '@/features/composer/composerQueue';
import { drawerDiag, useListDiag, useScrollDiag } from '@/features/diagnostics/drawerDiag';
import { describeHttpFailure, useDirection, useT } from '@/i18n/useT';
import { useChatStreamStore, type ChatTurn } from '@/state/chatStreams';
import { useChatStatus } from '@/state/chatStreamSelectors';
import { useDemoStore, useInDemo } from '@/state/demo';
import { useUndecidedSends } from '@/state/undecidedSends';
import { ErrorState, List, ListSkeleton, Presence, SCROLL_FADE_WIDTH, Stack, Text, useTheme, VScrollFade } from '@/ui';
import { EasedFade, Fade } from '@/ui/layout/VScrollFade';
import { lineHeightOf } from '@/ui/text/Text';
import { typeScale } from '@/ui/tokens/type';

import { useAnswerComparison } from '../compare/useAnswerComparison';
import { AssistantBubble } from './AssistantBubble';
import { AutomationBubble } from './AutomationBubble';
import { JumpButton } from './JumpButton';
import { registerJumpToMessage } from './jumpToMessage';
import { MessageActionsContext } from './MessageActionsContext';
import { ScheduleRunDivider } from './ScheduleRunDivider';
import { UserBubble } from './UserBubble';
import { useFollowScroll } from './useFollowScroll';
import { useTranscript } from './useTranscript';
import type { MessageContext } from './useMessageActions';

export interface MessageListViewProps {
    /** Oldest first, as GAIA stores them. */
    messages: readonly Message[];
    loading?: boolean;
    error?: unknown;
    onRetry?: () => void;
    /** The answer being written, shown under the last message. */
    live?: ReactNode;
    /** The chat, so each answer can show its file changes. */
    sessionId?: string;
    /** The reply whose failure the model-server fix in `live` explains. */
    fixShownBelowId?: number | null;
    /** The reply the tail offers Continue under. */
    continueShownId?: number | null;
    /** No turn is running, so a chat with no messages says it is empty. */
    idle?: boolean;
    /** A chat that can't be continued leaves out the line that says to send a message. */
    readOnly?: boolean;
    /** Documents end just above, so the top fade is a whole line tall and no half line shows. */
    underDocs?: boolean;
}

// A long chat draws a few screens around the view, not the whole history.
const WINDOW_SIZE = 7;
const INITIAL_ROWS = 8;
const BATCH_ROWS = 6;
const RETRY_MS = 120;

/** A chat with no messages: the new-chat greeting's look, smaller. */
export function EmptyChat({ readOnly }: { readOnly: boolean }) {
    const t = useT();
    return (
        <Stack align="center" gap="sm" paddingX="lg" paddingY="xl" testID="chat-empty">
            <Text role="title" align="center" accessibilityRole="header">{t('chat.empty.title')}</Text>
            {readOnly ? null : <Text tone="muted" align="center">{t('chat.empty.hint')}</Text>}
        </Stack>
    );
}

/** `shown` is newest first, so the messages after `index` are the ones before it. */
function contextOf(shown: readonly Message[], index: number): MessageContext {
    for (let i = index - 1; i >= 0; i--) {
        if (shown[i].role === 'user') return { laterTurns: i + 1, latest: index === 0 };
    }
    return { laterTurns: 0, latest: index === 0 };
}

/** The running turn's own reply, already saved: the turn still shows it, so the transcript leaves it out until the turn ends. */
function withoutLiveReply(messages: Message[], asked: ChatTurn['asked'], replyId: number | undefined): Message[] {
    const at = asked ? messages.findLastIndex((m) => m.role === 'user' && !m.automation && m.id > asked.after && m.content.trim() === asked.text) : -1;
    const isLive = (m: Message, i: number) => m.role === 'assistant' && !m.automation && (m.id === replyId || (at >= 0 && i > at));
    return messages.some(isLive) ? messages.filter((m, i) => !isLive(m, i)) : messages;
}

const TOP_EDGE = { position: 'absolute', top: 0, start: 0, end: 0, height: SCROLL_FADE_WIDTH, pointerEvents: 'none' } as const;

/** Whether messages are hidden past an inverted list's edges: older ones above, newer ones under the message box. */
function useHiddenMessages() {
    const box = useRef({ content: 0, view: 0, offset: 0 });
    const [olderAbove, setOlderAbove] = useState(false);
    const [newerBelow, setNewerBelow] = useState(false);
    const measure = useCallback((part: Partial<typeof box.current>) => {
        const { content, view, offset } = Object.assign(box.current, part);
        setOlderAbove(view > 0 && content - view - offset > 1);
        setNewerBelow(view > 0 && content > view + 1 && offset > 1);
    }, []);
    return { olderAbove, newerBelow, measure };
}

export function MessageListView({ messages, loading = false, error, onRetry, live, sessionId, fixShownBelowId = null, continueShownId = null, idle = false, readOnly = false, underDocs = false }: MessageListViewProps) {
    const rtl = useDirection() === 'rtl';
    const t = useT();
    const { listRef, following, showJump, onScroll: followScroll, onScrollSettled, jumpToBottom } = useFollowScroll<Message>(sessionId);
    useListDiag({ following, rows: messages.length, loading, error: !!error });
    const { onScroll, onContentSizeChange } = useScrollDiag(followScroll);
    const { colors } = useTheme();
    const { height: windowHeight, fontScale } = useWindowDimensions();
    const { olderAbove, newerBelow, measure } = useHiddenMessages();
    const scrolled = (e: NativeSyntheticEvent<NativeScrollEvent>) => measure({ offset: e.nativeEvent.contentOffset.y });
    const [areaHeight, setAreaHeight] = useState(0);
    // The demo's note ends in a straight edge, so what scrolls under it needs a fade that grows with the text. `Fade` takes at most a quarter of its box.
    const introSeen = useDemoStore((s) => s.introSeen);
    const underNote = useInDemo() && !introSeen;
    const tallFade = SCROLL_FADE_WIDTH * Math.max(1, fontScale);
    const lineFade = Math.max(SCROLL_FADE_WIDTH, lineHeightOf(typeScale.body, 'body', rtl) * fontScale);
    const topFade = underNote ? Math.max(tallFade, underDocs ? lineFade : 0) : underDocs ? lineFade : undefined;
    const latency = useMemo(() => latencyByMessage(messages), [messages]);
    const shown = useMemo(() => messages.filter((m) => m.role !== 'system' || m.automation || parseScheduleRunMarker(m.content)).reverse(), [messages]);
    const newestReply = shown.find((m) => m.role === 'assistant')?.id;

    const shownRef = useRef(shown);
    useEffect(() => {
        shownRef.current = shown;
    });
    const bringIntoView = useCallback(
        (index: number) => {
            drawerDiag('scroll-to-index', { index });
            listRef.current?.scrollToIndex({ index, viewPosition: 0.5, animated: true });
        },
        [listRef],
    );

    // One callback per message, so a row that didn't change keeps its props and skips its render.
    const collapsers = useRef(new Map<number, () => void>());
    const collapseTo = useCallback(
        (id: number) => {
            let collapse = collapsers.current.get(id);
            if (!collapse) {
                collapse = () => bringIntoView(shownRef.current.findIndex((m) => m.id === id));
                collapsers.current.set(id, collapse);
            }
            return collapse;
        },
        [bringIntoView],
    );

    const renderItem = useCallback(
        ({ item, index }: { item: Message; index: number }) => {
            if (item.automation) return <AutomationBubble message={item} origin={item.automation} />;
            if (item.role === 'system') {
                const run = parseScheduleRunMarker(item.content);
                return run ? <ScheduleRunDivider n={run.n} time={run.time} /> : null;
            }
            const context = contextOf(shown, index);
            return item.role === 'user' ? (
                <UserBubble message={item} onCollapse={collapseTo(item.id)} context={context} />
            ) : (
                <AssistantBubble
                    message={item}
                    context={context}
                    sessionId={sessionId}
                    newest={item.id === newestReply}
                    fixShownBelow={item.id === fixShownBelowId}
                    continueShown={item.id === continueShownId}
                    earlierKept={shown[index + 1]?.role === 'user' && shown[index + 1]?.retryOf != null}
                    latencyMs={item.stats?.seconds != null ? item.stats.seconds * 1000 : latency.get(item.id)}
                />
            );
        },
        [shown, collapseTo, sessionId, newestReply, fixShownBelowId, continueShownId, latency],
    );
    // A row outside the rendered window has no measured offset: go near it, then ask again once it has drawn.
    const retried = useRef<number | null>(null);
    const onScrollToIndexFailed = useCallback(
        ({ averageItemLength, index }: { averageItemLength: number; index: number }) => {
            drawerDiag('scroll-to-index-failed', { index });
            listRef.current?.scrollToOffset({ offset: averageItemLength * index, animated: true });
            if (retried.current === index) {
                retried.current = null;
                return;
            }
            retried.current = index;
            setTimeout(() => bringIntoView(index), RETRY_MS);
        },
        [listRef, bringIntoView],
    );
    const header = useMemo(() => (live ? <>{live}</> : undefined), [live]);

    useEffect(
        () =>
            registerJumpToMessage((messageId) => {
                const index = shown.findIndex((m) => m.id === messageId);
                if (index < 0) return false;
                retried.current = null;
                bringIntoView(index);
                return true;
            }),
        [shown, bringIntoView, retried],
    );

    if (loading) return <ListSkeleton rows={6} label={t('chat.loadingMessages')} />;
    if (error) {
        const failure = describeHttpFailure(error, t);
        return <ErrorState title={failure.text} detail={failure.detail} onRetry={onRetry} />;
    }

    if (idle && shown.length === 0) {
        return (
            <View style={{ flex: 1, minHeight: 0, justifyContent: 'center' }}>
                {/* Large text can be taller than the room, and would spill over the title and the message box. */}
                <VScrollFade maxHeight={windowHeight} style={{ flexShrink: 1, minHeight: 0 }} keyboardShouldPersistTaps="handled" testID="chat-empty-room">
                    <EmptyChat readOnly={readOnly} />
                    {live}
                </VScrollFade>
            </View>
        );
    }

    return (
        <View
            style={{ flex: 1, minHeight: 0 }}
            onLayout={(e) => {
                drawerDiag('area-layout', { h: e.nativeEvent.layout.height });
                setAreaHeight(e.nativeEvent.layout.height);
            }}
        >
            <List<Message>
                listRef={listRef}
                inverted
                data={shown}
                keyExtractor={(m) => String(m.id)}
                renderItem={renderItem}
                ListHeaderComponent={header}
                onScroll={(e) => {
                    scrolled(e);
                    onScroll(e);
                }}
                // Android can drop the last scroll event, which would leave the fade over the first message.
                onScrollBeginDrag={onScrollSettled}
                onScrollEndDrag={scrolled}
                onMomentumScrollEnd={(e) => {
                    scrolled(e);
                    onScroll(e);
                    onScrollSettled();
                }}
                onLayout={(e) => measure({ view: e.nativeEvent.layout.height })}
                scrollEventThrottle={64}
                maintainVisibleContentPosition={following ? undefined : { minIndexForVisible: 0 }}
                windowSize={WINDOW_SIZE}
                initialNumToRender={INITIAL_ROWS}
                maxToRenderPerBatch={BATCH_ROWS}
                removeClippedSubviews={Platform.OS === 'android'}
                onScrollToIndexFailed={onScrollToIndexFailed}
                onContentSizeChange={(width, height) => {
                    measure({ content: height });
                    onContentSizeChange(width, height);
                }}
                testID="transcript"
            />
            <Presence show={olderAbove} style={topFade ? { ...TOP_EDGE, height: topFade * 4 } : TOP_EDGE}>
                <Fade side="top" color={colors.bgPrimary} height={topFade} testID="transcript-fade" />
            </Presence>
            {/* Over the list, not beside it: the list keeps its size, and the fade stays just above the button's row. */}
            <View style={[StyleSheet.absoluteFill, { pointerEvents: 'box-none' }]}>
                <View style={{ flex: 1, pointerEvents: 'none' }}>
                    <EasedFade show={newerBelow} side="bottom" color={colors.bgPrimary} testID="transcript-fade-end" />
                </View>
                {/* Another chat starts with the row closed, at once. */}
                <JumpButton key={sessionId} visible={showJump} onPress={jumpToBottom} areaHeight={areaHeight} />
            </View>
        </View>
    );
}

/** A chat's transcript, from the PC. `live` is the answer still being written. */
export const MessageList = memo(function MessageList({
    sessionId,
    live,
    readOnly = false,
    sessionLoading = false,
    fixShownBelowId = null,
    continueShownId = null,
    waiting = false,
    underDocs = false,
}: {
    underDocs?: boolean;
    sessionId: string;
    live?: ReactNode;
    readOnly?: boolean;
    /** The chat's agent isn't known yet, so Try again, Resend and Edit say to wait. */
    sessionLoading?: boolean;
    fixShownBelowId?: number | null;
    continueShownId?: number | null;
    /** Messages wait for GAIA to start, so the chat doesn't call itself empty. */
    waiting?: boolean;
}) {
    const query = useMessages(sessionId);
    const { resend, retry } = useChatActions(sessionId);
    const status = useChatStatus(sessionId);
    const { comparing } = useAnswerComparison(sessionId);
    const undecided = useUndecidedSends(sessionId);
    const saved = query.data?.messages;
    const asked = useChatStreamStore((s) => s.turns[sessionId]?.asked);
    const replyId = useChatStreamStore((s) => s.turns[sessionId]?.replyId);
    const read = useMemo(() => {
        const shown = status === 'idle' ? (saved ?? []) : withoutLiveReply(saved ?? [], asked, replyId);
        const missing = undecided.filter((s) => {
            const copy = findSaved({ text: s.text, known: s.known && new Set(s.known), fresh: s.fresh, at: s.at }, shown);
            // While it is still being sent, a copy that may be its own isn't shown twice.
            return !shown.some((m) => m.id === s.id) && !(copy && (copy.certain || status !== 'idle'));
        });
        if (!missing.length) return shown;
        return [...shown, ...missing.map((s): Message => ({ id: s.id, session_id: sessionId, role: 'user', content: s.text, created_at: s.at, rag_sources: null }))];
    }, [saved, undecided, sessionId, status, asked, replyId]);
    const messages = useTranscript(sessionId, read);
    // A chat that never loaded still shows what was sent to it, also while it is read again.
    const onlySent = !saved && messages.length > 0 && query.errorUpdateCount > 0;
    const actions = useMemo(() => {
        const keep = (text: string, error?: GaiaError, replaceFrom?: number) => queueUnsent(sessionId, text, error, replaceFrom);
        return {
            send: (text: string, replaceFrom?: number) => resend(text, keep, replaceFrom),
            retry: (replyId: number | null) => (sessionLoading ? Promise.reject(new GaiaError('mobileApp.chat.stillLoading')) : tryAgainOnce(sessionId, (again) => retry(replyId, again))),
            busy: status !== 'idle' || comparing,
            readOnly,
            loading: sessionLoading,
        };
    }, [sessionId, resend, retry, status, comparing, readOnly, sessionLoading]);
    return (
        <MessageActionsContext.Provider value={actions}>
            <MessageListView
                messages={messages}
                loading={query.isPending && !onlySent}
                error={saved || onlySent ? null : query.error}
                onRetry={() => void query.refetch()}
                live={live}
                sessionId={sessionId}
                fixShownBelowId={fixShownBelowId}
                continueShownId={continueShownId}
                idle={status === 'idle' && !comparing && !waiting}
                readOnly={readOnly}
                underDocs={underDocs}
            />
        </MessageActionsContext.Provider>
    );
});
