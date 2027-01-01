// Copyright(C) 2026 Advanced Micro Devices, Inc. All rights reserved.
// SPDX-License-Identifier: MIT

import * as Clipboard from 'expo-clipboard';
import Animated, { useAnimatedStyle, useSharedValue, withTiming } from 'react-native-reanimated';
import { useRouter } from 'expo-router';
import { Image, ScrollView, View, type ImageSourcePropType, type SectionList as RNSectionList } from 'react-native';
import { memo, useCallback, useContext, useEffect, useMemo, useRef, useState, type ReactNode } from 'react';

import { APP_NAME } from '@webui/utils/constants';
import { anyScheduleRunning } from '@webui/utils/scheduleRun.core';
import { runStepView, withoutGloss } from '@webui/utils/runStep';
import { hiddenAutomatedCount } from '@webui/utils/sessionGrouping';
import { CHAT_DELETE_UNDO_MS } from '@webui/utils/undo';

import { useDeleteSession, useLoadGate, useMarkRead, useRenameSession, useSchedules, useSessions, useSessionSearch, useSetChatIcon, useSetPinned } from '@/data';
import { ModelStatusPill } from '@/features/model';
import { openSettings } from '@/features/settings/openSettings';
import { UnreachableDrawerLine } from '@/features/unreachable/UnreachableSign';
import { WaitsForPc } from '@/features/states/WaitsForPc';
import { DownloadChip, useChipView } from '@/features/setup/DownloadChip';
import { NotificationsEntry } from '@/features/notifications';
import { PhoneChatRow } from '@/features/offline/PhoneChatRow';
import { OFFLINE_RESUME } from '@/features/offline/placeSwitch';
import { GaiaApiError } from '@/api/errors';
import { WidthProbe } from '@/features/nav/WidthProbe';
import { describeErrorWith, describeHttpFailure, ltr, useT } from '@/i18n/useT';
import { useNeedsPc } from '@/features/states/useNeedsPc';
import {
    Button,
    Chip,
    EmptyState,
    Icon,
    IconButton,
    ListRow,
    FirstLine,
    HeaderRow,
    HeaderTag,
    useControlsRoom,
    useHeaderTag,
    ListSkeleton,
    Notice,
    Presence,
    Row,
    Screen,
    SearchField,
    SectionHeader,
    SectionList,
    Stack,
    Spacer,
    StatusWord,
    ChatIcon,
    Swap,
    Text,
    useMotion,
    hueColor,
    useTheme,
} from '@/ui';
import { TITLE_MAX_FONT_SCALE, useLargeText } from '@/ui/theme/a11y';
import { CircleAlert, Ellipsis, EyeOff, Monitor, Settings, SquarePen, X } from '@/ui/icons';
import { openChat } from '@/features/nav/navigation';
import { usePcReach, useWaitsForPc } from '@/state/pcReach';
import { useChatRunsStore } from '@/state/chatRuns';
import { UndoBar, useUndo } from '@/features/undo';

import { ChatRowSheets, type RowSheet } from './ChatRowSheets';
import { declaredNavEntries, type NavEntry } from './navEntries';
import { RowStatusMark } from './RowStatusMark';
import { EyesGateContext, StatusEyes, type EyesGate } from './StatusEyes';
import { SearchResultRow } from './SearchResultRow';
import { useShowAutomated } from './showAutomated';
import { useMarkReadWhenSeen } from './useMarkReadWhenSeen';
import { useNow } from './useNow';
import {
    buildChatSections,
    chatListState,
    copyRowText,
    rowFailure,
    rowText,
    runChips,
    searchedSessions,
    RING,
    type ChatRow,
    type ChatSection,
    type RunChip,
    type CopyNotice,
    type LiveRuns,
    type QueuedMessage,
    type RowErrorKind,
} from './chatList';

const VIEWABILITY = { itemVisiblePercentThreshold: 1 } as const;

export interface ChatListError {
    kind: RowErrorKind;
    error: unknown;
}

export interface ChatDrawerContentProps {
    activeId?: string | null;
    /** Opens the chat; the drawer closes itself after the pick. */
    onSelect: (sessionId: string) => void;
    /** Shows the close button when given; a permanent sidebar has nothing to close. */
    onClose?: () => void;
    /** Shows a New chat button in the header when given. */
    onNewChat?: () => void;
    /** Route names the navigator declares; the section entries for the others stay hidden. */
    routeNames?: readonly string[];
    /** The section open now, so its entry is the only selected row. */
    activeRoute?: string | null;
    onOpenRoute?: (route: string) => void;
    /** Shows a Your PCs button in the header when given. */
    onPcs?: () => void;
    /** False while the drawer is closed, so the row eyes hold still. Defaults to open. */
    awake?: boolean;
    live?: LiveRuns;
    queues?: Readonly<Record<string, readonly QueuedMessage[]>>;
    /** The last failed row action, shown as an alert until the next one succeeds. */
    error?: ChatListError | null;
    /** Dev gallery only: opens with this search typed, or this row's sheet already open. */
    dev?: { query?: string; sheet?: { rowId: string; mode: RowSheet['mode'] } };
}

export function ChatDrawerContent({ activeId, onSelect, onClose, onNewChat, onPcs, routeNames = [], activeRoute, onOpenRoute, awake = true, live, queues, error, dev }: ChatDrawerContentProps) {
    const t = useT();
    const sessions = useSessions();
    const now = useNow();
    const [text, setText] = useState(dev?.query ?? '');
    const [showAutomated, toggleAutomated] = useShowAutomated();
    const search = useSessionSearch(text, showAutomated);
    const entries = useMemo(() => declaredNavEntries(routeNames), [routeNames]);
    // No poll of its own: AppPolls re-reads this query as often as the desktop does. A failed read leaves the row plain.
    const schedules = useSchedules({ focused: false });
    const scheduleRunning = !schedules.isError && anyScheduleRunning(schedules.data?.schedules ?? []);
    const q = text.trim();
    const open = useCallback((route: string) => {
        setText('');
        onOpenRoute?.(route);
    }, [onOpenRoute]);
    // Opening a chat or leaving the drawer ends the search.
    const select = useCallback((id: string) => {
        setText('');
        onSelect(id);
    }, [onSelect]);
    const close = useCallback(() => {
        setText('');
        onClose?.();
    }, [onClose]);
    const newChat = useCallback(() => {
        setText('');
        onNewChat?.();
    }, [onNewChat]);
    const hits = useMemo(
        () => new Map(search.query === q ? (search.data?.results ?? []).map((r) => [r.session_id, r]) : []),
        [search.query, search.data, q],
    );
    const router = useRouter();
    const remove = useDeleteSession();
    const mutateDelete = remove.mutateAsync;
    // The open chat is left the moment its delete is confirmed; Undo goes back only from the new chat it left for.
    const leftOpen = useRef<string | null>(null);
    const reopen = useCallback(
        (id: string) => {
            if (leftOpen.current !== id) return;
            leftOpen.current = null;
            if (activeId == null && !activeRoute) openChat(router, id);
        },
        [activeId, activeRoute, router],
    );
    const deleteChat = useUndo<string>({ commit: mutateDelete, onUndo: reopen, holdMs: CHAT_DELETE_UNDO_MS });
    const confirmDelete = (id: string) => {
        leftOpen.current = id === activeId ? id : null;
        deleteChat.defer(id, t('mobileApp.undo.chatDeleted'));
        if (id === activeId) router.replace('/');
    };
    const hiddenIds = deleteChat.hidden;
    const shown = useMemo(() => {
        const found = q ? searchedSessions(sessions.data?.sessions ?? [], q, hits) : (sessions.data?.sessions ?? []);
        return hiddenIds.length ? found.filter((s) => !hiddenIds.includes(s.id)) : found;
    }, [sessions.data, q, hits, hiddenIds]);
    const sections = useMemo(
        () => buildChatSections({ sessions: shown, activeId, live, queues, now, showAutomated }),
        [shown, activeId, live, queues, now, showAutomated],
    );
    const chips = useMemo(() => runChips(sections, t), [sections, t]);
    const listRef = useRef<RNSectionList<ChatRow, ChatSection>>(null);
    const motion = useMotion();
    const [flash, setFlash] = useState<string | null>(null);
    const flashTimer = useRef<ReturnType<typeof setTimeout> | null>(null);
    useEffect(() => () => { if (flashTimer.current) clearTimeout(flashTimer.current); }, []);
    const jumpTo = useCallback(
        (chip: RunChip) => {
            listRef.current?.scrollToLocation({ sectionIndex: chip.at.sectionIndex, itemIndex: chip.at.itemIndex, viewPosition: 0.05, animated: !motion.reduced });
            setFlash(chip.at.id);
            if (flashTimer.current) clearTimeout(flashTimer.current);
            flashTimer.current = setTimeout(() => setFlash(null), 1200);
        },
        [motion.reduced],
    );
    const runsLine = chips.length ? (
        <Presence show kind="height">
            <Stack paddingX="lg" paddingY="xs" testID="drawer-runs">
                {/* One under another at large text, so a long chip has the row to wrap in. */}
                <Row gap="sm" wrap stack>
                    {chips.map((c) => (
                        <Presence key={c.dot} show>
                            <Chip label={c.label} accessibilityLabel={c.label} onPress={() => jumpTo(c)} testID={`drawer-runs-${c.dot}`} />
                        </Presence>
                    ))}
                </Row>
            </Stack>
        </Presence>
    ) : null;
    const hiddenCount = hiddenAutomatedCount([...(sessions.data?.sessions ?? [])]);
    const state = chatListState(sessions, sections);
    const gate = useLoadGate([sessions]);
    const timedOut = state === 'loading' && gate.phase === 'failed';
    const searchFailed = q !== '' && search.query === q && search.isError;
    const settled = search.settled || searchFailed;
    const [visible, setVisible] = useState<ReadonlySet<string> | null>(null);
    const onViewable = useCallback(({ viewableItems }: { viewableItems: { item: ChatRow | null }[] }) => {
        setVisible(new Set(viewableItems.flatMap((v) => (v.item ? [v.item.id] : []))));
    }, []);
    const eyesGate = useMemo<EyesGate>(() => ({ awake, visible }), [awake, visible]);
    const rowCount = sections.reduce((n, s) => n + s.data.length, 0);

    const [failure, setFailure] = useState<ChatListError | null>(null);
    const [picked, setPicked] = useState<RowSheet | null>(null);
    const [copied, setCopied] = useState<CopyNotice | null>(null);
    const copiedTimer = useRef<ReturnType<typeof setTimeout> | null>(null);
    useEffect(() => () => { if (copiedTimer.current) clearTimeout(copiedTimer.current); }, []);
    const copyRow = (kind: 'copyId' | 'copyTitle', row: ChatRow) => {
        void copyRowText(kind, row, t, Clipboard.setStringAsync).then((notice) => {
            setFailure(null);
            setCopied(notice);
            if (copiedTimer.current) clearTimeout(copiedTimer.current);
            copiedTimer.current = setTimeout(() => setCopied(null), 2000);
        });
    };
    const [devSheet, setDevSheet] = useState(dev?.sheet);
    const devRow = devSheet ? sections.flatMap((s) => s.data).find((r) => r.id === devSheet.rowId) : undefined;
    const target = picked ?? (devSheet && devRow ? { row: devRow, mode: devSheet.mode } : null);
    const setTarget = useCallback((next: RowSheet | null) => {
        setDevSheet(undefined);
        setPicked(next);
    }, []);
    const openMenu = useCallback((row: ChatRow) => setTarget({ row, mode: 'menu' }), [setTarget]);
    const renderItem = useCallback(
        ({ item }: { item: ChatRow }) =>
            q ? (
                <SearchResultRow
                    row={item}
                    query={q}
                    snippet={hits.get(item.id)?.field === 'message' ? hits.get(item.id)!.snippet : null}
                    onSelect={select}
                />
            ) : (
                <Flash on={flash === item.id}>
                    <ChatListRow row={item} onSelect={select} onMore={openMenu} />
                </Flash>
            ),
        [q, hits, select, openMenu, flash],
    );
    const outcome = (kind: RowErrorKind) => ({
        onSuccess: () => setFailure(null),
        onError: (e: unknown) => setFailure({ kind, error: e }),
    });
    const rename = useRenameSession();
    const setPinned = useSetPinned();
    const setIcon = useSetChatIcon();
    const markRead = useMarkRead();
    const mutateRead = markRead.mutate;
    const markSeen = useCallback((id: string) => mutateRead(id, { onError: (e) => setFailure({ kind: 'markRead', error: e }) }), [mutateRead]);
    useMarkReadWhenSeen(activeId, sessions.data?.sessions.find((s) => s.id === activeId)?.unread, markSeen);
    const alert = failure ?? error;
    const largeText = useLargeText();
    const reach = usePcReach();
    const pcAway = useWaitsForPc();
    const pc = useNeedsPc();
    // No chats on the phone and no answer from the PC: loading until that is known, then one calm line.
    const unread = state === 'loading' || state === 'error';
    const waitsForPc = unread && pcAway;
    const loading = unread && (reach === 'unknown' || (state === 'loading' && !timedOut)) && !waitsForPc;

    // A typed query hides the nav rows so the match count and results sit under the field, above the keyboard.
    const navRows = q !== '' ? null : (
        <>
            {onNewChat ? (
                <View style={{ flexShrink: 0 }}>
                    <ListRow title={t('sidebar.newChat')} titleMaxScale={TITLE_MAX_FONT_SCALE} leading={<Icon icon={SquarePen} size="sm" tone="secondary" />} onPress={newChat} />
                </View>
            ) : null}
            <View style={{ flexShrink: 0 }}>
                <PhoneChatRow
                    onOpen={() => {
                        close();
                        router.push(OFFLINE_RESUME);
                    }}
                />
            </View>
            {entries.filter((e) => !e.footer).map((e) => (
                <NavRow key={e.key} entry={e} active={activeRoute === e.route} running={e.key === 'schedules' ? scheduleRunning : undefined} onOpen={open} />
            ))}
        </>
    );
    const settingsEntry = entries.find((e) => e.footer);
    const footerRows = (
        <View style={{ flexShrink: 0 }}>
            <DownloadChipRow onPress={() => { close(); openSettings('model'); }} />
            <Stack paddingX="lg" paddingY="sm" testID="drawer-footer">
                <Row gap="sm">
                    {settingsEntry ? (
                        <IconButton
                            icon={Settings}
                            variant={activeRoute === settingsEntry.route ? 'filled' : 'outlined'}
                            label={t(settingsEntry.labelKey)}
                            onPress={() => open(settingsEntry.route)}
                            testID={`drawer-nav-${settingsEntry.key}`}
                        />
                    ) : null}
                    <NotificationsEntry compact active={activeRoute === 'notifications'} onOpen={() => open('notifications')} />
                    <View style={{ flex: 1, minWidth: 0 }}>
                        <ModelStatusPill compact />
                    </View>
                </Row>
            </Stack>
        </View>
    );
    const notices = (
        <>
            {alert ? (
                <Stack paddingX="gutter" paddingY="xs">
                    <Notice tone="danger" {...rowFailure(alert.kind, alert.error, t)} />
                </Stack>
            ) : null}
            {copied ? (
                <Stack paddingX="gutter" paddingY="xs">
                    <Notice tone={copied.tone} role={copied.tone === 'success' ? 'status' : undefined} message={copied.message} />
                </Stack>
            ) : null}
            {loading ? <ListSkeleton rows={8} /> : null}
            {waitsForPc ? <Presence show><WaitsForPc message="mobileApp.chats.listUnavailable" /></Presence> : null}
            {(state === 'error' || timedOut) && !loading && !waitsForPc ? <ListError error={sessions.error ?? gate.error} onRetry={gate.retry} /> : null}
            {state === 'empty' && q === '' ? <EmptyState title={t('sidebar.empty')} /> : null}
            {q !== '' && searchFailed ? (
                <Notice
                    tone="danger"
                    title={t('mobileApp.chats.searchFailedLabel')}
                    message={search.error instanceof GaiaApiError ? ltr(search.error.detail) : t.compose((say) => describeErrorWith(search.error, say))}
                />
            ) : null}
            {q !== '' && !searchFailed && settled && search.data?.truncated ? (
                <Notice tone="info" role="note" message={t('sidebar.searchCapped', { n: search.data.results.length })} />
            ) : null}
            {q !== '' && settled && rowCount > 0 ? (
                <Stack paddingX="lg" paddingY="xs">
                    <Text role="caption" tone="muted">{t.plural('sidebar.matchCount', rowCount)}</Text>
                </Stack>
            ) : null}
            {q !== '' && rowCount === 0 && state !== 'loading' && state !== 'error' ? (
                <EmptyState title={settled ? t('sidebar.noMatch') : t('sidebar.searching')} />
            ) : null}
        </>
    );
    const automated =
        hiddenCount > 0 ? (
            <Stack paddingX="lg" paddingY="sm">
                <Chip
                    label={showAutomated ? t('sidebar.hideBackground') : t.plural('sidebar.showBackground', hiddenCount)}
                    selected={showAutomated}
                    onPress={toggleAutomated}
                />
            </Stack>
        ) : null;
    // The rows above the chats scroll with them, so a short sidebar never squeezes rows into each other; at large text sizes the pinned footer scrolls too.
    const list =
        state === 'list' ? (
            <SectionList<ChatRow, ChatSection>
                listRef={listRef}
                sections={sections}
                automaticallyAdjustKeyboardInsets
                keyboardShouldPersistTaps="handled"
                keyboardDismissMode="on-drag"
                keyExtractor={(row) => row.id}
                accessibilityLabel={t('sidebar.recent')}
                ListHeaderComponent={<>{navRows}{runsLine}{notices}</>}
                ListFooterComponent={<>{automated}{largeText ? footerRows : null}</>}
                renderSectionHeader={({ section }) => <SectionHeader title={t(section.titleKey)} />}
                renderItem={renderItem}
                onViewableItemsChanged={onViewable}
                viewabilityConfig={VIEWABILITY}
            />
        ) : null;

    return (
        <EyesGateContext.Provider value={eyesGate}>
        <Screen
            edges={['top', 'bottom', 'start']}
            banner={null}
            footerBleed
            header={
                <>
                    <Header onClose={onClose ? close : undefined} onPcs={onPcs} />
                    <UnreachableDrawerLine />
                </>
            }
            footer={largeText ? undefined : footerRows}
        >
            <Stack paddingX="lg" paddingY="sm">
                <SearchField locked={pc} value={text} onChangeText={setText} placeholder={t.bare('sidebar.search')} accessibilityLabel={t('sidebar.search')} />
            </Stack>
            {list ?? (
                <ScrollView keyboardShouldPersistTaps="handled" keyboardDismissMode="on-drag" automaticallyAdjustKeyboardInsets>
                    {navRows}
                    {runsLine}
                    {notices}
                    {automated}
                    {largeText ? footerRows : null}
                </ScrollView>
            )}
            <UndoBar undo={deleteChat} testID="chat-undo-bar" />
            <ChatRowSheets
                target={target}
                onTarget={setTarget}
                onRename={(id, title) => rename.mutate({ sessionId: id, title }, outcome('rename'))}
                onChangeIcon={(id, icon, hue) => setIcon.mutateAsync({ sessionId: id, icon, hue }).then(() => undefined)}
                onSetPinned={(id, pinned) => setPinned.mutate({ id, pinned }, outcome(pinned ? 'pin' : 'unpin'))}
                onDelete={confirmDelete}
                onCopy={copyRow}
            />
        </Screen>
        </EyesGateContext.Provider>
    );
}

/** Fades a row's background in, holds it while `on`, then fades it out and unmounts; Reduce Motion uses a short cross-fade. */
function Flash({ on, children }: { on: boolean; children: ReactNode }) {
    const { colors } = useTheme();
    const motion = useMotion();
    const opacity = useSharedValue(0);
    const [mounted, setMounted] = useState(on);
    if (on && !mounted) setMounted(true);
    const inMs = motion.reduced ? motion.duration.fast : motion.duration.standard;
    const outMs = motion.reduced ? motion.duration.fast : motion.duration.slow;
    useEffect(() => {
        if (on) {
            opacity.value = withTiming(1, { duration: inMs });
            return;
        }
        opacity.value = withTiming(0, { duration: outMs });
        const gone = setTimeout(() => setMounted(false), outMs + 50);
        return () => clearTimeout(gone);
    }, [on, inMs, outMs, opacity]);
    const style = useAnimatedStyle(() => ({ opacity: opacity.value }));
    return (
        <View>
            {mounted ? (
                <Animated.View
                    pointerEvents="none"
                    testID="row-highlight"
                    style={[{ position: 'absolute', top: 0, bottom: 0, start: 0, end: 0, backgroundColor: colors.accentDim }, style]}
                />
            ) : null}
            {children}
        </View>
    );
}

/** The chat list's failure, list-sized: it scrolls with the rows and is never clipped. */
function ListError({ error, onRetry }: { error: unknown; onRetry: () => void }) {
    const t = useT();
    const failure = describeHttpFailure(error, t);
    return (
        <Stack paddingX="lg" paddingY="sm" gap="sm" align="start">
            <Row gap="sm" align="start">
                <FirstLine role="label">
                    <Icon icon={CircleAlert} size="sm" tone="danger" />
                </FirstLine>
                <Stack flex={1} gap="xs">
                    <Text role="label" tone="muted" accessibilityRole="alert">{failure.text}</Text>
                    {failure.detail ? <Text role="caption" tone="muted" dir="ltr">{failure.detail}</Text> : null}
                </Stack>
            </Row>
            <Button size="sm" label={t('msg.tryAgain')} onPress={onRetry} />
        </Stack>
    );
}

// The same mark as the web sidebar's brand.
const gaiaRobot: ImageSourcePropType = require('@webui/assets/gaia-robot.png');

/** The download progress chip above the footer; nothing, not even its padding, while no download runs. */
function DownloadChipRow({ onPress }: { onPress: () => void }) {
    if (!useChipView()) return null;
    return (
        <Stack paddingX="lg" paddingY="xs">
            <DownloadChip onPress={onPress} />
        </Stack>
    );
}

function Header({ onClose, onPcs }: { onClose?: () => void; onPcs?: () => void }) {
    const t = useT();
    const largeText = useLargeText();
    const buttons = (
        <>
            {onPcs ? <IconButton icon={Monitor} label={t('mobileApp.pairing.pcs.title')} onPress={onPcs} testID="pcs-drawer-button" /> : null}
            {onClose ? <IconButton icon={X} label={t('sidebar.collapse')} onPress={onClose} /> : null}
        </>
    );
    // At large text sizes the name gets its own line, so three buttons beside it don't break it mid-word.
    if (largeText) {
        return (
            <Stack paddingX="lg" paddingY="sm" gap="xs" accessibilityRole="header">
                <HeaderRow role={false}>
                    <HeaderTag />
                    <Spacer />
                    {buttons}
                </HeaderRow>
                <Row gap="sm">
                    <BrandMark />
                    <Stack flex={1}>
                        <BrandName />
                    </Stack>
                </Row>
            </Stack>
        );
    }
    return (
        <Stack paddingX="lg" paddingY="sm">
            <HeaderRow>
                <TaggedBrand />
                {buttons}
            </HeaderRow>
        </Stack>
    );
}

const BRAND_MARK_SIZE = 24;

function BrandMark() {
    return <Image source={gaiaRobot} accessible={false} style={{ width: BRAND_MARK_SIZE, height: BRAND_MARK_SIZE }} />;
}

function BrandName() {
    return (
        <Text role="title" weight="semibold">
            {APP_NAME}
        </Text>
    );
}

/** The tag beside the mark and name, or under the name where one line can't hold both, so the name never breaks. */
function TaggedBrand() {
    const { space } = useTheme();
    const tag = useHeaderTag();
    // The same placement as the header's row.
    const controls = useControlsRoom({ below: space.sm, margin: space.lg });
    const [room, setRoom] = useState<number | null>(null);
    const [tagWidth, setTagWidth] = useState<number | null>(null);
    const [nameWidth, setNameWidth] = useState<number | null>(null);
    const measured = room !== null && tagWidth !== null && nameWidth !== null;
    const under = !!tag && measured && tagWidth + BRAND_MARK_SIZE + nameWidth + 2 * space.sm > room;
    // Only window controls make the header this narrow; held unseen there until measured, so the tag never jumps.
    const unmeasured = !!tag && (controls.left > 0 || controls.right > 0) && !measured;
    return (
        <View
            testID="drawer-brand"
            onLayout={(e) => setRoom(e.nativeEvent.layout.width)}
            // One tree for both, so the tag keeps its open sheet when it moves.
            style={{ flex: 1, flexDirection: under ? 'column-reverse' : 'row', alignItems: under ? 'stretch' : 'center', gap: under ? space.xs : space.sm, opacity: unmeasured ? 0 : 1 }}
        >
            {tag ? (
                <View
                    testID="drawer-brand-tag"
                    onLayout={(e) => setTagWidth(e.nativeEvent.layout.width)}
                    style={{ flexShrink: 0, alignSelf: under ? 'flex-start' : 'center', marginStart: under ? BRAND_MARK_SIZE + space.sm : 0 }}
                >
                    <HeaderTag />
                </View>
            ) : null}
            {tag ? (
                <WidthProbe onWidth={setNameWidth} testID="drawer-brand-probe">
                    <BrandName />
                </WidthProbe>
            ) : null}
            <View style={{ flexDirection: 'row', alignItems: 'center', gap: space.sm, flexGrow: under ? 0 : 1 }}>
                <BrandMark />
                <View style={{ flexGrow: 1, flexShrink: 0 }}>
                    <BrandName />
                </View>
            </View>
        </View>
    );
}

/** `running` is set only for a page that can have something going on; it then shows GAIA's eyes and the word. */
function NavRow({ entry, active, running, onOpen }: { entry: NavEntry; active: boolean; running?: boolean; onOpen: (route: string) => void }) {
    const t = useT();
    const { colors } = useTheme();
    const { awake } = useContext(EyesGateContext);
    // The chat list's on-screen ids don't cover this row, so only the drawer being open gates its eyes.
    const gate = useMemo<EyesGate>(() => ({ awake, visible: null }), [awake]);
    const title = t(entry.labelKey);
    const word = t.bare('schedules.card.running');
    return (
        <View style={{ flexShrink: 0 }}>
            <ListRow
                title={title}
                titleMaxScale={TITLE_MAX_FONT_SCALE}
                selected={active}
                leading={<Icon icon={entry.icon} size="sm" tone="secondary" color={entry.hue && hueColor(colors, entry.hue)} duo />}
                accessory={
                    running === undefined ? undefined : (
                        <Presence show={running}>
                            <EyesGateContext.Provider value={gate}>
                                <Row gap="xs">
                                    <StatusEyes id={entry.key} act="tool" />
                                    <Text role="caption" tone="muted" numberOfLines={1} maxScale={TITLE_MAX_FONT_SCALE}>{word}</Text>
                                </Row>
                            </EyesGateContext.Provider>
                        </Presence>
                    )
                }
                accessibilityLabel={running ? `${title}, ${word}` : undefined}
                onPress={() => onOpen(entry.route)}
                testID={`drawer-nav-${entry.key}`}
            />
        </View>
    );
}

const ChatListRow = memo(function ChatListRow({ row, onSelect, onMore }: { row: ChatRow; onSelect: (sessionId: string) => void; onMore: (row: ChatRow) => void }) {
    const t = useT();
    const text = rowText(row, t);
    const step = useChatRunsStore((s) => (row.dot === 'running' ? s.list?.activity?.[row.id]?.step : undefined));
    const run = useMemo(() => (row.dot === 'running' ? runStepView(step ?? undefined, t) : null), [row.dot, step, t]);
    const detail = run?.detail ? withoutGloss(run.detail) : '';
    // A status takes the icon's place, as on the desktop; a chat with none shows its own icon.
    const showStatus = !!row.dot && !!text.status;
    const hasIcon = showStatus || row.private || !row.dot;
    return (
        <ListRow
            title={row.title}
            titleLargeLines={2}
            wideTitle
            statusText={row.word && row.dot && !detail ? (run?.word ?? t.bare(row.word)) : undefined}
            emphasized={row.unread}
            selected={row.active}
            accessibilityLabel={text.aria}
            onPress={() => onSelect(row.id)}
            onLongPress={() => onMore(row)}
            trailing={<IconButton icon={Ellipsis} size="sm" label={t('row.moreActions', { title: row.title })} onPress={() => onMore(row)} />}
            leading={
                hasIcon ? (
                    <Row gap="xs">
                        <Swap keyed={row.dot ?? ''}>
                            <View style={{ width: 16, height: 16 }} accessible={showStatus && !row.word} accessibilityLabel={showStatus && !row.word ? text.status! : undefined}>
                                {row.dot ? <RowStatusMark id={row.id} status={row.dot} act={run?.act ?? 'think'} /> : <Swap keyed={`${row.icon}:${row.iconHue}`}><ChatIcon name={row.icon} hue={row.iconHue} /></Swap>}
                            </View>
                        </Swap>
                        {row.private ? <Icon icon={EyeOff} size="sm" label={t('row.private')} /> : null}
                    </Row>
                ) : undefined
            }
            statusLine={
                row.word && row.dot ? (
                    <Swap keyed={`${run?.word ?? row.word}${detail}`}>
                        <Row gap="xs">
                            <StatusWord status={RING[row.dot]} word={run?.word ?? t.bare(row.word)} />
                            {detail ? (
                                <Text role="caption" tone="muted" numberOfLines={1}>
                                    {`· ${detail}`}
                                </Text>
                            ) : null}
                        </Row>
                    </Swap>
                ) : undefined
            }
            subtitle={text.note ?? undefined}
            subtitleTone={text.noteFailed ? 'danger' : undefined}
        />
    );
});
