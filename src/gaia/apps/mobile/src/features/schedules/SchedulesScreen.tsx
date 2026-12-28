// Copyright(C) 2026 Advanced Micro Devices, Inc. All rights reserved.
// SPDX-License-Identifier: MIT

import { useCallback, useEffect, useRef, useState } from 'react';

import { translateDraw } from '@webui/i18n/registry';

import type { Automation, Schedule } from '@/api/client.types';
import { useAutomationAction, useAutomations, useDeleteAutomation, useDeleteSchedule, useLoadGate, useQueryFailure, useRunSchedule, useSchedules, useUpdateScheduleStatus } from '@/data';
import { ScreenHeader } from '@/features/nav/ScreenHeader';
import { SCHEDULES_POLL_MS } from '@/api/constants';
import { useReadError } from '@/features/states/WaitsForPc';
import { PageReads, ShownAsOf } from '@/features/states/ShownAsOf';
import { describeHttpFailure, useT } from '@/i18n/useT';
import { useScreenFocused } from '@/platform/useScreenFocused';
import { LoadGateView } from '@/features/states/LoadGateView';
import { Button, Icon, IconButton, List, ListSkeleton, Notice, Row, Screen, Stack, Text, useTheme } from '@/ui';
import { Clock, Plus, X } from '@/ui/icons';

import { isPcRefusal, PcOnlyNotice } from '../settings/PcOnlyNotice';
import { ChatScheduleCard } from './ChatScheduleCard';
import { ChipButton } from './ChipButton';
import { usePendingStates, type Observed, type PendingState } from './pendingStates';
import { NewScheduleSheet } from './NewScheduleSheet';
import { ScheduleCard, type ScheduleCardProps } from './ScheduleCard';
import { isCountdownRange } from '@webui/utils/scheduleText.core';
import { REMOVE_UNDO_MS } from '@webui/utils/undo';
import { useNeedsPc } from '@/features/states/useNeedsPc';

/** The desktop's `.schedule-section h4`: a bold muted label above the list. */
function ListHeading({ title }: { title: string }) {
    return (
        <Text role="label" weight="bold" tone="muted" accessibilityRole="header">
            {title}
        </Text>
    );
}

type ListRow = { kind: 'schedule'; schedule: Schedule } | { kind: 'chat'; item: Automation };

const IDLE_TICK_MS = 30_000;

/** The current time; ticks every second while a run is under a minute away, else twice a minute. */
function useClock(schedules: Schedule[]): Date {
    const [now, setNow] = useState(() => new Date());
    const counting = schedules.some((s) => s.status === 'active' && isCountdownRange(s.next_run_at, now));
    useEffect(() => {
        const timer = setInterval(() => setNow(new Date()), counting ? 1000 : IDLE_TICK_MS);
        return () => clearInterval(timer);
    }, [counting]);
    return now;
}

/** Re-reads the list just after the soonest active run is due, so its counts and times update at once. */
function useRefreshWhenDue(schedules: Schedule[], now: Date, refetch: () => void): void {
    const soonest = schedules
        .filter((s) => s.status === 'active' && s.next_run_at)
        .map((s) => new Date(s.next_run_at!).getTime())
        .filter((ms) => ms > now.getTime())
        .sort((a, b) => a - b)[0];
    useEffect(() => {
        if (soonest === undefined) return;
        const timer = setTimeout(refetch, soonest - Date.now() + 1000);
        return () => clearTimeout(timer);
    }, [soonest, refetch]);
}

/** Dev gallery only: the state a tap would reach. */
export interface SchedulesDevStart {
    form?: { when: string; name: string; prompt: string };
    editing?: string;
    error?: string;
    /** Opens with this schedule just deleted and its Undo showing (no timer). */
    deleted?: string;
    historyOpen?: string;
    /** Opens with this chat-made schedule just deleted and its Undo showing (no timer). */
    deletedChat?: { id: string; name: string };
}

/** A delete waiting on its Undo: a schedule by name, or a schedule made in chat by its automation id. */
type PendingDelete = { kind: 'schedule'; name: string } | { kind: 'chat'; id: string; name: string };

export interface SchedulesScreenProps {
    onOpenChat: (sessionId: string) => void;
    onOpenUnreadImages: ScheduleCardProps['onOpenUnreadImages'];
    /** Settings > Automations, where the reminders and alerts made in chat are listed. */
    onOpenAutomations: () => void;
    dev?: SchedulesDevStart;
}

export function SchedulesScreen(props: SchedulesScreenProps) {
    return (
        <PageReads>
            <SchedulesScreenPage {...props} />
        </PageReads>
    );
}

function SchedulesScreenPage({ onOpenChat, onOpenUnreadImages, onOpenAutomations, dev }: SchedulesScreenProps) {
    const pc = useNeedsPc();
    const t = useT();
    const { space } = useTheme();
    const focused = useScreenFocused();
    const query = useSchedules({ focused });
    const gate = useLoadGate([query]);
    const update = useUpdateScheduleStatus();
    const run = useRunSchedule();
    const remove = useDeleteSchedule();
    const automationsQuery = useAutomations(focused ? SCHEDULES_POLL_MS : undefined);
    const automationsFailure = useQueryFailure(automationsQuery);
    const automationsError = useReadError(automationsFailure.failed ? automationsFailure.error : null);
    const automationAction = useAutomationAction();
    const removeAutomation = useDeleteAutomation();
    const [actionError, setActionError] = useState<{ text: string; detail?: string } | null>(dev?.error ? { text: dev.error } : null);
    const [creating, setCreating] = useState(dev?.form !== undefined);
    const [editingName, setEditingName] = useState<string | null>(dev?.editing ?? null);
    // As on the PC, a deleted schedule or chat-made one leaves the list at once but is deleted only
    // when its Undo runs out, or when this screen closes.
    const [pendingDelete, setPendingDelete] = useState<PendingDelete | null>(
        dev?.deleted ? { kind: 'schedule', name: dev.deleted } : dev?.deletedChat ? { kind: 'chat', ...dev.deletedChat } : null,
    );
    const pendingRef = useRef<PendingDelete | null>(null);
    const deleteTimer = useRef<ReturnType<typeof setTimeout> | null>(null);
    const removeRef = useRef(remove.mutate);
    const removeAutomationRef = useRef(removeAutomation.mutate);
    const setPendingRef = useRef<(id: string, state: PendingState) => void>(() => undefined);
    const clearPendingRef = useRef<(id: string) => void>(() => undefined);
    const settlePendingRef = useRef<(id: string) => void>(() => undefined);
    const refetchRef = useRef<() => void>(() => undefined);
    const callbacksRef = useRef<{ onSuccess: () => void; onError: (error: Error) => void } | null>(null);
    const commitDelete = useCallback(() => {
        if (deleteTimer.current !== null) clearTimeout(deleteTimer.current);
        deleteTimer.current = null;
        const held = pendingRef.current;
        pendingRef.current = null;
        setPendingDelete(null);
        if (!held) return;
        const key = held.kind === 'schedule' ? `schedule:${held.name}` : `chat:${held.id}`;
        setPendingRef.current(key, 'deleted');
        const settled = {
            onSuccess: () => {
                settlePendingRef.current(key);
                refetchRef.current();
                callbacksRef.current?.onSuccess();
            },
            onError: (error: Error) => {
                clearPendingRef.current(key);
                callbacksRef.current?.onError(error);
            },
        };
        if (held.kind === 'schedule') removeRef.current(held.name, settled);
        else removeAutomationRef.current(held.id, settled);
    }, []);
    const askDelete = useCallback((held: PendingDelete) => {
        commitDelete();
        pendingRef.current = held;
        setPendingDelete(held);
        deleteTimer.current = setTimeout(commitDelete, REMOVE_UNDO_MS);
    }, [commitDelete]);
    const undoDelete = useCallback(() => {
        if (deleteTimer.current !== null) clearTimeout(deleteTimer.current);
        deleteTimer.current = null;
        pendingRef.current = null;
        setPendingDelete(null);
    }, []);
    useEffect(() => commitDelete, [commitDelete]);
    const observe = (id: string): Observed => {
        if (id.startsWith('schedule:')) {
            const found = query.data?.schedules.find((s) => `schedule:${s.name}` === id);
            return { state: found ? (found.status === 'paused' ? 'paused' : 'active') : undefined, readAt: query.dataUpdatedAt };
        }
        const found = automationsQuery.data?.automations.find((a) => `chat:${a.id}` === id);
        return { state: found ? (found.paused ? 'paused' : 'active') : undefined, readAt: automationsQuery.dataUpdatedAt };
    };
    const { pending, set: setPending, settle: settlePending, clear: clearPending } = usePendingStates(observe, query.dataUpdatedAt + automationsQuery.dataUpdatedAt);
    const schedules = (query.data?.schedules ?? [])
        .filter((s) => !(pendingDelete?.kind === 'schedule' && pendingDelete.name === s.name) && pending[`schedule:${s.name}`]?.state !== 'deleted')
        .map((s) => {
            const state = pending[`schedule:${s.name}`]?.state;
            return state === 'active' || state === 'paused' ? { ...s, status: state } : s;
        });
    const editing = schedules.find((s) => s.name === editingName);
    const chatMade = (automationsQuery.data?.automations ?? [])
        .filter((a) => !(pendingDelete?.kind === 'chat' && pendingDelete.id === a.id) && pending[`chat:${a.id}`]?.state !== 'deleted')
        .map((a) => {
            const state = pending[`chat:${a.id}`]?.state;
            return state === 'active' || state === 'paused' ? { ...a, paused: state === 'paused' } : a;
        });
    const rows: ListRow[] = [...schedules.map((schedule): ListRow => ({ kind: 'schedule', schedule })), ...chatMade.map((item): ListRow => ({ kind: 'chat', item }))];
    // The Undo notice lives in the list header, so the list stays up while the only row is pending delete.
    const hasRows = rows.length > 0;
    const showList = hasRows || pendingDelete !== null;
    const now = useClock(schedules);
    useRefreshWhenDue(schedules, now, () => void query.refetch());

    const callbacks = {
        onSuccess: () => setActionError(null),
        onError: (error: Error) => setActionError(describeHttpFailure(error, t)),
    };
    useEffect(() => {
        removeRef.current = remove.mutate;
        removeAutomationRef.current = removeAutomation.mutate;
        setPendingRef.current = setPending;
        clearPendingRef.current = clearPending;
        settlePendingRef.current = settlePending;
        refetchRef.current = () => void query.refetch();
        callbacksRef.current = callbacks;
    });

    return (
        <Screen header={<ScreenHeader title={translateDraw(t.locale, 'schedules.title')} />}>
            <NewScheduleSheet open={creating} onClose={() => setCreating(false)} initial={dev?.form} />
            {editing ? <NewScheduleSheet key={editing.id} open editing={editing} onClose={() => setEditingName(null)} /> : null}
            <Stack paddingX="lg" paddingY="sm" gap="sm">
                <Text role="label" tone="secondary" testID="schedules-purpose">
                    {t('schedules.purpose')}
                </Text>
                <ShownAsOf />
                <Row gap="sm" wrap>
                    {hasRows ? (
                        <ChipButton locked={pc} label={t.bare('schedules.new')} accessibilityLabel={t('schedules.new')} icon={Plus} variant="accent" onPress={() => setCreating(true)} testID="schedules-new" />
                    ) : null}
                    <ChipButton
                        label={t.bare('mobileApp.schedules.automationsLink')}
                        accessibilityLabel={t('mobileApp.schedules.automationsLink')}
                        icon={Clock}
                        onPress={onOpenAutomations}
                        testID="schedules-automations-link"
                    />
                </Row>
            </Stack>
            <LoadGateView gate={gate} skeleton={<ListSkeleton rows={4} />} failedTitle={t('schedules.loadFailed')} />
            {query.data && !showList ? (
                <Stack flex={1} align="center" justify="center" gap="md" padding="xl" testID="schedules-empty">
                    <Icon icon={Clock} size="lg" tone="muted" />
                    <Text role="title" weight="semibold" align="center">
                        {t('mobileApp.schedules.emptyTitle')}
                    </Text>
                    <Text tone="secondary" align="center">
                        {t('mobileApp.schedules.emptyHint')}
                    </Text>
                    <Row justify="center">
                        <Button locked={pc} label={t('schedules.new')} icon={Plus} variant="secondary" testID="schedules-empty-new" onPress={() => setCreating(true)} />
                    </Row>
                </Stack>
            ) : null}
            {showList ? (
                <List<ListRow>
                    data={rows}
                    keyExtractor={(row) => (row.kind === 'schedule' ? row.schedule.id : `chat-${row.item.id}`)}
                    accessibilityLabel={t('schedules.list')}
                    contentContainerStyle={{ paddingHorizontal: space.lg, paddingBottom: space.xl, gap: space.sm }}
                    ListHeaderComponent={
                        <Stack gap="sm">
                            {pendingDelete ? (
                                <Notice
                                    tone="info"
                                    message={t('schedules.deleted', { name: pendingDelete.name })}
                                    action={{ label: t.bare('docs.undo'), onPress: undoDelete }}
                                    testID="schedules-deleted"
                                />
                            ) : null}
                            {actionError ? (
                                <Row gap="sm" align="start">
                                    <Stack flex={1}>
                                        <Notice tone="danger" message={actionError.text} detail={actionError.detail} />
                                    </Stack>
                                    <IconButton icon={X} label={t('schedules.dismissError')} onPress={() => setActionError(null)} />
                                </Row>
                            ) : null}
                            {automationsError && isPcRefusal(automationsError) ? <PcOnlyNotice testID="schedules-chat-pc-only" /> : null}
                            {automationsError && !isPcRefusal(automationsError) ? (
                                <Notice
                                    tone="danger"
                                    message={t('mobileApp.settings.automations.loadFailed')}
                                    detail={describeHttpFailure(automationsError, t).text}
                                    testID="schedules-chat-load-failed"
                                />
                            ) : null}
                            <ListHeading title={t('schedules.list')} />
                        </Stack>
                    }
                    renderItem={({ item: row }) =>
                        row.kind === 'chat' ? (
                            <ChatScheduleCard
                                item={row.item}
                                now={now}
                                onTogglePaused={() => {
                                    const key = `chat:${row.item.id}`;
                                    setPending(key, row.item.paused ? 'active' : 'paused');
                                    // `mutateAsync`: `mutate` callbacks run only for the last of several taps.
                                    automationAction.mutateAsync({ ref: row.item.id, action: row.item.paused ? 'resume' : 'pause' }).then(
                                        () => { settlePending(key); callbacks.onSuccess(); },
                                        (error: Error) => { clearPending(key); callbacks.onError(error); },
                                    );
                                }}
                                onDelete={() => askDelete({ kind: 'chat', id: row.item.id, name: row.item.name })}
                            />
                        ) : (
                        <ScheduleCard
                            schedule={row.schedule}
                            now={now}
                            runPending={run.isPending && run.variables === row.schedule.name}
                            onOpenChat={onOpenChat}
                            onOpenUnreadImages={onOpenUnreadImages}
                            onRunNow={() => run.mutate(row.schedule.name, callbacks)}
                            onToggleStatus={() => {
                                const key = `schedule:${row.schedule.name}`;
                                const status = row.schedule.status === 'active' ? 'paused' : 'active';
                                setPending(key, status);
                                update.mutateAsync({ name: row.schedule.name, status }).then(
                                    () => { settlePending(key); void query.refetch(); callbacks.onSuccess(); },
                                    (error: Error) => { clearPending(key); callbacks.onError(error); },
                                );
                            }}
                            onDelete={() => askDelete({ kind: 'schedule', name: row.schedule.name })}
                            onEdit={() => setEditingName(row.schedule.name)}
                            initialHistoryOpen={dev?.historyOpen === row.schedule.name}
                        />
                        )
                    }
                />
            ) : null}
        </Screen>
    );
}
