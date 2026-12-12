// Copyright(C) 2026 Advanced Micro Devices, Inc. All rights reserved.
// SPDX-License-Identifier: MIT

import { useCallback, useEffect, useRef, useState } from 'react';

import type { Schedule } from '@/api/client.types';
import { useDeleteSchedule, useRunSchedule, useQueryFailure, useSchedules, useUpdateScheduleStatus } from '@/data';
import { ScreenHeader } from '@/features/nav/ScreenHeader';
import { describeHttpFailure, useT } from '@/i18n/useT';
import { Button, ErrorState, Icon, IconButton, List, ListSkeleton, Notice, Row, Screen, Stack, Text, useTheme } from '@/ui';
import { Clock, Plus, X } from '@/ui/icons';

import { ChipButton } from './ChipButton';
import { NewScheduleSheet } from './NewScheduleSheet';
import { ScheduleCard } from './ScheduleCard';
import { isCountdownRange } from '@webui/utils/scheduleText.core';
import { REMOVE_UNDO_MS } from '@webui/utils/undo';

/** The desktop's `.schedule-section h4`: a bold muted label above the list. */
function ListHeading({ title }: { title: string }) {
    return (
        <Text role="label" weight="bold" tone="muted" accessibilityRole="header">
            {title}
        </Text>
    );
}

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
}

export interface SchedulesScreenProps {
    onOpenChat: (sessionId: string) => void;
    /** Settings > Automations, where the reminders and alerts made in chat are listed. */
    onOpenAutomations: () => void;
    dev?: SchedulesDevStart;
}

export function SchedulesScreen({ onOpenChat, onOpenAutomations, dev }: SchedulesScreenProps) {
    const t = useT();
    const { space } = useTheme();
    const query = useSchedules();
    const failure = useQueryFailure(query);
    const update = useUpdateScheduleStatus();
    const run = useRunSchedule();
    const remove = useDeleteSchedule();
    const [actionError, setActionError] = useState<{ text: string; detail?: string } | null>(dev?.error ? { text: dev.error } : null);
    const [creating, setCreating] = useState(dev?.form !== undefined);
    const [editingName, setEditingName] = useState<string | null>(dev?.editing ?? null);
    // As on the PC, a deleted schedule leaves the list at once but is deleted only
    // when its Undo runs out, or when this screen closes.
    const [pendingDelete, setPendingDelete] = useState<string | null>(dev?.deleted ?? null);
    const pendingRef = useRef<string | null>(null);
    const deleteTimer = useRef<ReturnType<typeof setTimeout> | null>(null);
    const removeRef = useRef(remove.mutate);
    const callbacksRef = useRef<Parameters<typeof remove.mutate>[1]>(undefined);
    const commitDelete = useCallback(() => {
        if (deleteTimer.current !== null) clearTimeout(deleteTimer.current);
        deleteTimer.current = null;
        const name = pendingRef.current;
        pendingRef.current = null;
        setPendingDelete(null);
        if (name) removeRef.current(name, callbacksRef.current);
    }, []);
    const askDelete = useCallback((name: string) => {
        commitDelete();
        pendingRef.current = name;
        setPendingDelete(name);
        deleteTimer.current = setTimeout(commitDelete, REMOVE_UNDO_MS);
    }, [commitDelete]);
    const undoDelete = useCallback(() => {
        if (deleteTimer.current !== null) clearTimeout(deleteTimer.current);
        deleteTimer.current = null;
        pendingRef.current = null;
        setPendingDelete(null);
    }, []);
    useEffect(() => commitDelete, [commitDelete]);
    const schedules = (query.data?.schedules ?? []).filter((s) => s.name !== pendingDelete);
    const editing = schedules.find((s) => s.name === editingName);
    const now = useClock(schedules);
    useRefreshWhenDue(schedules, now, () => void query.refetch());

    const callbacks = {
        onSuccess: () => setActionError(null),
        onError: (error: Error) => setActionError(describeHttpFailure(error, t)),
    };
    useEffect(() => {
        removeRef.current = remove.mutate;
        callbacksRef.current = callbacks;
    });

    return (
        <Screen header={<ScreenHeader title={t('schedules.title')} />}>
            <NewScheduleSheet open={creating} onClose={() => setCreating(false)} initial={dev?.form} />
            {editing ? <NewScheduleSheet key={editing.id} open editing={editing} onClose={() => setEditingName(null)} /> : null}
            <Stack paddingX="lg" paddingY="sm">
                <Row gap="sm" wrap>
                    {schedules.length > 0 ? (
                        <ChipButton label={t.bare('schedules.new')} accessibilityLabel={t('schedules.new')} icon={Plus} variant="accent" onPress={() => setCreating(true)} testID="schedules-new" />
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
            {query.isPending && !failure.failed ? <ListSkeleton rows={4} /> : null}
            {failure.failed ? (
                <ErrorState title={t('schedules.loadFailed')} message={describeHttpFailure(failure.error, t).text} detail={describeHttpFailure(failure.error, t).detail} onRetry={() => void query.refetch()} />
            ) : null}
            {query.data && schedules.length === 0 ? (
                <Stack flex={1} align="center" justify="center" gap="md" padding="xl" testID="schedules-empty">
                    <Icon icon={Clock} size="lg" tone="muted" />
                    <Text role="title" weight="semibold" align="center">
                        {t('mobileApp.schedules.emptyTitle')}
                    </Text>
                    <Text tone="secondary" align="center">
                        {t('mobileApp.schedules.emptyHint')}
                    </Text>
                    <Row justify="center">
                        <Button label={t('schedules.new')} icon={Plus} variant="secondary" testID="schedules-empty-new" onPress={() => setCreating(true)} />
                    </Row>
                </Stack>
            ) : null}
            {schedules.length > 0 ? (
                <List<Schedule>
                    data={schedules}
                    keyExtractor={(s) => s.id}
                    accessibilityLabel={t('schedules.list')}
                    contentContainerStyle={{ paddingHorizontal: space.lg, paddingBottom: space.xl, gap: space.sm }}
                    ListHeaderComponent={
                        <Stack gap="sm">
                            {pendingDelete ? (
                                <Notice
                                    tone="info"
                                    message={t('schedules.deleted', { name: pendingDelete })}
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
                            <ListHeading title={t('schedules.list')} />
                        </Stack>
                    }
                    renderItem={({ item }) => (
                        <ScheduleCard
                            schedule={item}
                            now={now}
                            runPending={run.isPending && run.variables === item.name}
                            onOpenChat={onOpenChat}
                            onRunNow={() => run.mutate(item.name, callbacks)}
                            onToggleStatus={() =>
                                update.mutate({ name: item.name, status: item.status === 'active' ? 'paused' : 'active' }, callbacks)
                            }
                            onDelete={() => askDelete(item.name)}
                            onEdit={() => setEditingName(item.name)}
                            initialHistoryOpen={dev?.historyOpen === item.name}
                        />
                    )}
                />
            ) : null}
        </Screen>
    );
}
