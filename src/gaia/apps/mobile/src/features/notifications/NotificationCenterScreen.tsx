// Copyright(C) 2026 Advanced Micro Devices, Inc. All rights reserved.
// SPDX-License-Identifier: MIT

import { memo, useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { View, type AccessibilityActionEvent, type FlatList } from 'react-native';
import Animated from 'react-native-reanimated';
import { useShallow } from 'zustand/react/shallow';

import { isolate, translateDraw } from '@webui/i18n/registry';
import type { GaiaNotification, NotificationType } from '@webui/types/agent';

import { useConfirmTool } from '@/data';
import { useApprovalArm } from '@/features/chat/permission/useApprovalArm';
import { describeHttpFailure, useDirection, useLocaleCode, useT, timeWords } from '@/i18n/useT';
import { GaiaApiError } from '@/api/errors';
import { TOOL_CONFIRM_TIMEOUT_MS } from '@/api/constants';
import { useChatStreamStore, useResolvedPrompt } from '@/state/chatStreams';
import {
    clearNotifications,
    dismissNotification,
    FILTER_ORDER,
    markAllNotificationsRead,
    markNotificationRead,
    recordNotificationResponse,
    selectUnreadCount,
    selectVisible,
    setNotificationFilter,
    useNotificationStore,
} from '@/state/notifications';
import { usePermissionPromptStore } from '@/state/permissionPrompts';
import { Badge, Button, Chip, Divider, EmptyState, FirstLine, Icon, IconButton, List, Notice, Pressable, Row, Screen, ScrollFade, type ScrollFadeHandle, Stack, Text, useTheme } from '@/ui';
import { useLargeText } from '@/ui/theme/a11y';
import { Bell, CalendarClock, Check, CircleAlert, CircleCheck, Info, ShieldAlert, Trash2, TriangleAlert, X, type LucideIcon } from '@/ui/icons';

import { SettingsHeader } from '../settings/SettingsHeader';
import { FILTER_LABELS, notificationText, relativeTime } from './notificationText';

const ICONS: Record<NotificationType, { icon: LucideIcon; tone: 'accent' | 'warning' | 'danger' | 'success' | 'secondary' }> = {
    permission_request: { icon: ShieldAlert, tone: 'warning' },
    policy_alert: { icon: ShieldAlert, tone: 'warning' },
    security_alert: { icon: TriangleAlert, tone: 'danger' },
    status_change: { icon: CircleCheck, tone: 'success' },
    info: { icon: Info, tone: 'accent' },
    error: { icon: CircleAlert, tone: 'danger' },
    automation: { icon: CalendarClock, tone: 'accent' },
};

/** The notification center: a pushed screen, opened from the bell in the drawer's footer. */
export function NotificationCenterScreen({ onBack, onOpenChat, receiptId }: { onBack: () => void; onOpenChat: (sessionId: string) => void; receiptId?: string }) {
    const t = useT();
    const listRef = useRef<FlatList<GaiaNotification>>(null);
    const items = useNotificationStore(useShallow(selectVisible));
    const filter = useNotificationStore((s) => s.filter);
    const unread = useNotificationStore(selectUnreadCount);
    const pending = useChatStreamStore(useShallow((s) => Object.values(s.turns).flatMap((turn) => turn.pendingPermission?.confirm_id ?? [])));
    const history = usePermissionPromptStore((s) => s.history);
    const now = useNow();
    const locale = useLocaleCode();
    const targetIndex = receiptId ? items.findIndex((n) => n.type === 'policy_alert' && n.receiptId === receiptId) : -1;
    const target = targetIndex >= 0 ? items[targetIndex] : undefined;
    const targetId = target?.id;
    const retry = useRef<ReturnType<typeof setTimeout>>(undefined);

    // As the web UI does, center the receipt's notification once it is in the list.
    useEffect(() => {
        if (!targetId) return;
        const index = items.findIndex((n) => n.id === targetId);
        listRef.current?.scrollToIndex({ index, viewPosition: 0.5, animated: true });
        // eslint-disable-next-line react-hooks/exhaustive-deps
    }, [targetId]);
    useEffect(() => () => clearTimeout(retry.current), []);

    // An unmeasured row has no offset yet: jump near it so it renders, then center it.
    const onScrollToIndexFailed = useCallback((info: { index: number; averageItemLength: number }) => {
        listRef.current?.scrollToOffset({ offset: info.averageItemLength * info.index, animated: false });
        clearTimeout(retry.current);
        retry.current = setTimeout(() => listRef.current?.scrollToIndex({ index: info.index, viewPosition: 0.5, animated: true }), 100);
    }, []);

    const renderItem = useCallback(
        ({ item: n }: { item: GaiaNotification }) => (
            <NotificationItem
                n={n}
                now={now}
                locale={locale}
                waiting={pending.includes(n.confirmId ?? n.id)}
                answered={n.response ?? history[n.sessionId ?? '']?.find((h) => h.id === n.id)?.response}
                onOpenChat={onOpenChat}
            />
        ),
        [now, locale, pending, history, onOpenChat],
    );

    return (
        <Screen
            header={
                <SettingsHeader
                    title={translateDraw(t.locale, 'notifications.title')}
                    backLabel={t('setup.back')}
                    onBack={onBack}
                    titleEnd={unread > 0 ? <Badge shape="pill" label={String(unread)} tone="accent" /> : undefined}
                />
            }
            footer={
                items.length > 0 ? (
                    <Row gap="sm" justify="between">
                        <Button label={t.bare('notifications.markAllRead')} accessibilityLabel={t('notifications.markAllRead')} icon={Check} variant="secondary" size="sm" disabled={unread === 0} onPress={markAllNotificationsRead} testID="ntf-mark-all" />
                        <Button label={t('notifications.clear')} icon={Trash2} variant="secondary" size="sm" onPress={clearNotifications} testID="ntf-clear" />
                    </Row>
                ) : undefined
            }
            footerDivider
        >
            <List
                listRef={listRef}
                data={items}
                keyExtractor={(n) => n.id}
                renderItem={renderItem}
                onScrollToIndexFailed={onScrollToIndexFailed}
                contentContainerStyle={{ flexGrow: 1 }}
                ListHeaderComponent={
                    <>
                        <FilterRow filter={filter} />
                        {receiptId && !target ? (
                            <Stack paddingX="gutter" paddingY="sm">
                                <Notice tone="warning" message={t('activity.policy.receiptUnavailable')} testID="ntf-receipt-missing" />
                            </Stack>
                        ) : null}
                    </>
                }
                ListEmptyComponent={<EmptyState title={t('notifications.empty')} icon={Bell} />}
            />
        </Screen>
    );
}

/** One scrolling row of filter chips: a fade marks more to the side, and the selected chip is kept in view. */
function FilterRow({ filter }: { filter: NotificationType | null }) {
    const t = useT();
    const { space } = useTheme();
    const dir = useDirection();
    const ref = useRef<ScrollFadeHandle>(null);
    const xs = useRef<Record<string, number>>({});
    const key = filter ?? 'all';
    const reveal = () => {
        const x = xs.current[key];
        if (x !== undefined && dir === 'ltr') ref.current?.scrollTo({ x: Math.max(0, x - space.gutter), animated: true });
    };
    useEffect(reveal, [key]); // eslint-disable-line react-hooks/exhaustive-deps
    const chip = (id: string, label: string, kind: NotificationType | null) => (
        <View key={id} onLayout={(e) => { xs.current[id] = e.nativeEvent.layout.x; if (id === key) reveal(); }}>
            <Chip role="tab" label={label} selected={filter === kind} onPress={() => setNotificationFilter(kind)} testID={`ntf-filter-${id}`} />
        </View>
    );
    return (
        <ScrollFade
            ref={ref}
            showsHorizontalScrollIndicator={false}
            accessibilityRole="tablist"
            contentContainerStyle={{ gap: space.sm, paddingHorizontal: space.gutter, paddingVertical: space.sm }}
            onContentSizeChange={reveal}
            testID="ntf-filters"
        >
            {chip('all', t('notifications.filter.all'), null)}
            {FILTER_ORDER.map((kind) => chip(kind, t(FILTER_LABELS[kind]), kind))}
        </ScrollFade>
    );
}

function useNow(): number {
    const [now, setNow] = useState(() => Date.now());
    useEffect(() => {
        const timer = setInterval(() => setNow(Date.now()), 30_000);
        return () => clearInterval(timer);
    }, []);
    return now;
}

interface ItemProps {
    n: GaiaNotification;
    now: number;
    locale: string;
    /** This phone is streaming the turn that is blocked on this approval. */
    waiting: boolean;
    answered: GaiaNotification['response'];
    onOpenChat: (sessionId: string) => void;
}

const NotificationItem = memo(function NotificationItem({ n, now, locale, waiting, answered, onOpenChat }: ItemProps) {
    const t = useT();
    const confirm = useConfirmTool();
    const arm = useApprovalArm();
    const resolved = useResolvedPrompt(n.sessionId ?? '', n.confirmId ?? n.id);
    const { icon, tone } = ICONS[n.type];
    const { title, message } = useMemo(() => notificationText(n, t), [n, t]);
    const approval = n.type === 'permission_request';
    const failed = confirm.isError ? describeHttpFailure(confirm.error, t) : null;
    // At large text sizes the time goes under the agent's name, which it would otherwise squeeze to nothing.
    const largeText = useLargeText();
    const { colors } = useTheme();
    const meta = (
        <Row gap="xs">
            <Text role="caption" tone="muted">{relativeTime(n.timestamp, now, timeWords(t), locale)}</Text>
            {n.read ? null : <View testID={`ntf-unread-${n.id}`} accessible={false} importantForAccessibility="no" style={{ width: 8, height: 8, borderRadius: 4, backgroundColor: colors.accentSolid }} />}
        </Row>
    );

    // Only Deny is answered from here: the chat's card shows the whole request, so that is where it can be allowed.
    const deny = () => {
        if (!n.sessionId) return;
        confirm.mutate(
            { session_id: n.sessionId, approved: false, always: false, confirm_id: n.confirmId },
            { onSuccess: () => recordNotificationResponse(n.id, 'deny') },
        );
    };
    const open = () => {
        markNotificationRead(n.id);
        if (n.sessionId) onOpenChat(n.sessionId);
    };

    // The PC waits on an ask for its full timeout whichever phone or screen is streaming; it is gone once the PC says so (404/409 on the answer, an expired event) or the timeout has passed.
    const refused = confirm.error instanceof GaiaApiError && (confirm.error.status === 404 || confirm.error.status === 409);
    useEffect(() => {
        if (refused && !n.read) markNotificationRead(n.id);
    }, [refused, n.read, n.id]);
    // The chat can hear that a request is over before this row hears that its own Deny was what ended it.
    const gone = !waiting && !confirm.isPending && (refused || resolved?.state === 'expired' || now - n.timestamp > TOOL_CONFIRM_TIMEOUT_MS);
    // iOS reads the row as one element and hides the buttons inside it, so each is also an action on the row.
    const canAnswer = approval && !!n.sessionId && !answered && !gone;
    const actions = [
        { name: 'dismiss', label: t('notifications.dismiss') },
        ...(canAnswer ? [{ name: 'openChat', label: t('notifications.devices.openChat') }, { name: 'deny', label: t('notifications.deny') }] : []),
    ];
    const onAction = (e: AccessibilityActionEvent) => {
        const name = e.nativeEvent.actionName;
        if (name === 'dismiss') dismissNotification(n.id);
        else if (name === 'openChat') open();
        else if (name === 'deny') deny();
    };

    // A row arriving above, or this row's buttons appearing, moves Deny: its taps wait again.
    return (
        <View
            testID={`ntf-${n.id}`}
            onLayout={arm.rearm}
        >
            <Divider />
            <Stack gap="xs" paddingX="lg" paddingY="md">
                {/* The row's controls sit beside its pressable parts, never inside one: nested pressables fight over touches and confuse VoiceOver. */}
                <Row gap="sm" align={largeText ? 'start' : 'center'}>
                    <Stack flex={1}>
                    <Pressable onPress={open} accessible={false} minSize={0}>
                        <Row gap="sm" align="start">
                            <FirstLine role="caption">
                                <Icon icon={icon} size="sm" tone={tone} />
                            </FirstLine>
                            <Stack flex={1}>
                                <Text role="caption" tone="muted" numberOfLines={1}>{n.agentName}</Text>
                                {largeText ? meta : null}
                            </Stack>
                            {largeText ? null : meta}
                        </Row>
                    </Pressable>
                    </Stack>
                    <IconButton icon={X} size="sm" label={t('notifications.dismiss')} onPress={() => dismissNotification(n.id)} />
                </Row>
                <Pressable
                    onPress={open}
                    accessibilityLabel={[n.read ? null : t('row.unread'), title, message].filter(Boolean).join('. ')}
                    accessibilityActions={actions}
                    onAccessibilityAction={onAction}
                >
                    <Stack gap="xs">
                        <Text role="ui" weight={n.read ? 'regular' : 'semibold'} testID={`ntf-title-${n.id}`}>{title}</Text>
                        <Text role="label" tone="secondary">{message}</Text>
                        {n.type === 'policy_alert' ? <PolicyDetails n={n} body={message} /> : null}
                    </Stack>
                </Pressable>
                {canAnswer ? (
                    <Row gap="sm" stack>
                        <Stack flex={1}>
                            <Button label={t('notifications.devices.openChat')} full wrap onPress={open} testID="ntf-open-chat" />
                        </Stack>
                        <Stack flex={1}>
                            <Animated.View style={arm.fadeStyle}>
                                <Button label={t('notifications.deny')} icon={X} variant="danger" full disabled={confirm.isPending || !arm.denyReady} onPress={() => arm.denyArmed() && deny()} testID="ntf-deny" />
                            </Animated.View>
                        </Stack>
                    </Row>
                ) : null}
                {approval && answered ? (
                    <Badge label={answered === 'allow' ? t('notifications.approved') : t('notifications.denied')} tone={answered === 'allow' ? 'success' : 'danger'} />
                ) : null}
                {approval && !answered && gone ? <Text role="caption" tone="muted">{t(refused ? 'notifications.answerExpired' : 'prompt.expired')}</Text> : null}
                {failed && !refused ? <Notice tone="danger" message={failed.text} detail={failed.detail} /> : null}
            </Stack>
        </View>
    );
});

/** The policy alert's facts. The reason row is dropped when it only repeats the alert's body. */
export function PolicyDetails({ n, body }: { n: GaiaNotification; body: string }) {
    const t = useT();
    const line = (label: string, value: string) => (
        <Row gap="sm" wrap>
            <Text role="caption" tone="muted">{label}</Text>
            <Text role="caption" code>{value}</Text>
        </Row>
    );
    return (
        <Stack gap="xs">
            {n.tool ? line(t('activity.policy.tool'), n.tool) : null}
            {n.reason && n.reason.trim() !== body.trim() ? (
                <Row gap="sm" wrap>
                    <Text role="caption" tone="muted">{t('notifications.reason')}</Text>
                    <Text role="body">{isolate(n.reason, 'ltr')}</Text>
                </Row>
            ) : null}
            {n.ruleIds && n.ruleIds.length > 0 ? line(t('activity.policy.rules'), n.ruleIds.join(', ')) : null}
            {n.policyVersion ? line(t('activity.policy.policy'), n.policyVersion) : null}
            {n.receiptId ? line(t('activity.policy.receipt'), n.receiptId) : (
                <Text role="caption" tone="muted">{t('activity.policy.receiptUnavailable')}</Text>
            )}
        </Stack>
    );
}
