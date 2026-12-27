// Copyright(C) 2026 Advanced Micro Devices, Inc. All rights reserved.
// SPDX-License-Identifier: MIT

import { useState, type ReactNode } from 'react';
import { View } from 'react-native';

import type { MessageKey, Say } from '@webui/i18n/registry';

import type { Schedule, ScheduleResult } from '@/api/client.types';
import { useScheduleResults } from '@/data';
import { describeHttpFailure, useT } from '@/i18n/useT';
import { ActionSheet, Button, Disclosure, Icon, IconButton, Notice, Pressable, Row, Stack, Surface, Text, useTheme, type SheetAction, FirstLine, LockGroup } from '@/ui';
import { TITLE_MAX_FONT_SCALE } from '@/ui/theme/a11y';
import { Clock, Ellipsis, Pause, Pencil, Play, Trash2, Zap } from '@/ui/icons';

import { dateLocale, translator } from '@webui/i18n/translator';
import { describeSchedule, formatTime, nextRunLine } from '@webui/utils/scheduleText.core';
import { splitUnreadImages } from '@webui/utils/unreadImages.core';
import { UnreadImagesNotice, type UnreadImagesPlace } from '@/features/states/UnreadImagesNotice';
import { useNeedsPc } from '@/features/states/useNeedsPc';

const STATUS: Record<Schedule['status'], { label: MessageKey; tone: 'success' | 'warning' | 'muted' }> = {
    active: { label: 'schedules.status.active', tone: 'success' },
    paused: { label: 'schedules.status.paused', tone: 'warning' },
    cancelled: { label: 'schedules.status.cancelled', tone: 'muted' },
};

/** A run's answer, shortened, or its error; what it says of images it left out always shows whole. */
function RunOutcome({ run, onOpenUnreadImages }: { run: ScheduleResult; onOpenUnreadImages: (place: UnreadImagesPlace) => void }) {
    const t = useT();
    const text = run.error || run.result || '';
    const unread = splitUnreadImages(t, text, run.unread_images);
    const body = unread ? unread.body : text || t('schedules.noOutput');
    return (
        <>
            {body ? (
                <Text role="label" tone={unread?.refused ? 'warning' : run.error ? 'danger' : 'secondary'} numberOfLines={run.error ? undefined : 6}>
                    {body}
                </Text>
            ) : null}
            {unread ? <UnreadImagesNotice note={unread.note} setting={unread.setting} documents={unread.documents} onOpen={onOpenUnreadImages} /> : null}
        </>
    );
}

/** The desktop's `.schedule-card-status`: a small tinted tag with square-ish corners, not a pill. */
function StatusTag({ label, tone }: { label: string; tone: 'success' | 'warning' | 'muted' }) {
    const { colors, radius } = useTheme();
    const bg = { success: colors.accentGreenDim, warning: colors.accentYellowDim, muted: colors.bgTertiary }[tone];
    return (
        <View style={{ backgroundColor: bg, borderRadius: radius.sm, paddingHorizontal: 8, paddingVertical: 2 }}>
            <Text role="caption" weight="semibold" tone={tone} numberOfLines={1} compact>
                {label}
            </Text>
        </View>
    );
}

/** The PC's pill CSS capitalizes its lowercase status keys; so do we, in the locale's own rules. */
function capitalized(label: string, locale: string | undefined): string {
    return label.charAt(0).toLocaleUpperCase(locale) + label.slice(1);
}

/** The desktop's `.schedule-card-error`: a tinted strip with a hairline border, amber for a run that never started. */
function ErrorStrip({ refused, children }: { refused: boolean; children: ReactNode }) {
    const { colors } = useTheme();
    return (
        <View style={{ borderWidth: 1, borderColor: refused ? colors.accentYellow : colors.danger, borderRadius: 6, backgroundColor: refused ? colors.accentYellowDim : colors.dangerDim, paddingHorizontal: 8, paddingVertical: 6 }}>
            {children}
        </View>
    );
}

export interface ScheduleCardProps {
    schedule: Schedule;
    now: Date;
    /** A run started from this phone has not been answered yet. */
    runPending: boolean;
    onOpenChat: (sessionId: string) => void;
    /** The PC's image setting or Documents, from the notice of images a run left out. */
    onOpenUnreadImages: (place: UnreadImagesPlace) => void;
    onRunNow: () => void;
    onToggleStatus: () => void;
    onDelete: () => void;
    onEdit: () => void;
    /** Dev gallery only: opens the card with its history open. */
    initialHistoryOpen?: boolean;
}

export function ScheduleCard({ schedule, now, runPending, onOpenChat, onOpenUnreadImages, onRunNow, onToggleStatus, onDelete, onEdit, initialHistoryOpen = false }: ScheduleCardProps) {
    const pc = useNeedsPc();
    const t = useT();
    const [menuOpen, setMenuOpen] = useState(false);
    const [historyOpen, setHistoryOpen] = useState(initialHistoryOpen);
    const history = useScheduleResults(schedule.name, schedule.last_run_at, historyOpen);
    const runs = history.data?.results ?? [];
    const historyShowsFailure = historyOpen && runs.some((r) => r.error);
    const lastUnread = schedule.last_error ? splitUnreadImages(t, schedule.last_error, schedule.last_unread_images) : null;

    const described = describeSchedule(schedule.description_parts, t);
    const running = schedule.running === true || runPending;
    const status = STATUS[schedule.status];
    const when = (fmt: (say: Say, locale: string | undefined) => string) =>
        t.compose((say, code) => fmt(say, dateLocale(translator(code))));

    const named = (key: MessageKey) => t('mobileApp.a11y.named', { action: t(key), name: schedule.name });
    const menuActions: SheetAction[] = [
        { label: t('schedules.card.edit'), icon: Pencil, disabled: running, locked: pc, onPress: onEdit, testID: `schedule-edit-${schedule.name}` },
        { label: t('schedules.card.delete'), icon: Trash2, destructive: true, locked: pc, onPress: onDelete, testID: `schedule-delete-${schedule.name}` },
    ];

    return (
        <Surface tone="secondary" radius="sm" border padding="md">
            <Stack gap="sm">
                <Pressable
                    minSize={0}
                    disabled={!schedule.session_id}
                    dimmed={false}
                    accessibilityHint={schedule.session_id ? t('mobileApp.schedules.openChatHint') : undefined}
                    onPress={() => onOpenChat(schedule.session_id!)}
                    testID={`schedule-card-${schedule.name}`}
                >
                    <Stack gap="sm">
                        <Row gap="sm" justify="between">
                            <Stack flex={1}>
                                <Text role="ui" weight="semibold" numberOfLines={1} maxScale={TITLE_MAX_FONT_SCALE}>
                                    {schedule.name}
                                </Text>
                            </Stack>
                            <StatusTag label={capitalized(t(status.label), t.locale)} tone={status.tone} />
                        </Row>
                        <Text role="label" tone="secondary" numberOfLines={3}>
                            {schedule.prompt}
                        </Text>
                        <Row align="start" gap="xs">
                            <FirstLine role="label">
                                <Icon icon={Clock} size="sm" tone="muted" />
                            </FirstLine>
                            <Stack flex={1}>
                                <Text role="label" tone="muted">
                                    {described ?? schedule.description}
                                </Text>
                            </Stack>
                        </Row>
                        <Row gap="md" wrap>
                            <Text role="label" tone="muted">
                                {t('schedules.card.runs', { n: schedule.run_count })}
                            </Text>
                            {schedule.error_count > 0 ? (
                                <Text role="label" tone="muted">
                                    {t('schedules.card.errors', { n: schedule.error_count })}
                                </Text>
                            ) : null}
                            <Text role="label" tone="muted">
                                {when((say, locale) => say('schedules.card.last', { when: formatTime(schedule.last_run_at, say, now, locale) }))}
                            </Text>
                            <Text role="label" tone="muted">
                                {when((say, locale) =>
                                    schedule.status === 'paused' ? say('schedules.card.next', { when: say('schedules.status.paused') }) : nextRunLine(schedule.next_run_at, now, say, locale),
                                )}
                            </Text>
                        </Row>
                        {schedule.last_error && !historyShowsFailure ? (
                            <ErrorStrip refused={!!lastUnread?.refused}>
                                <Stack gap="xs">
                                    {lastUnread?.refused ? null : <Text role="label">{t('mobileApp.schedules.card.lastFailedLabel')}</Text>}
                                    <Text role="label" dir={lastUnread?.refused ? 'auto' : 'ltr'}>{lastUnread ? lastUnread.body : schedule.last_error}</Text>
                                </Stack>
                            </ErrorStrip>
                        ) : null}
                    </Stack>
                </Pressable>
                {lastUnread && !historyShowsFailure ? <UnreadImagesNotice note={lastUnread.note} setting={lastUnread.setting} documents={lastUnread.documents} onOpen={onOpenUnreadImages} /> : null}
                <LockGroup locked={pc}>
                    <Row gap="xs" wrap>
                        <Button locked={pc} size="sm"
                            icon={Zap}
                            label={t(running ? 'schedules.card.running' : 'schedules.card.runNow')}
                            accessibilityLabel={named(running ? 'schedules.card.running' : 'schedules.card.runNow')}
                            disabled={running}
                            onPress={onRunNow}
                            testID={`schedule-run-${schedule.name}`}
                        />
                        <Button locked={pc} size="sm"
                            icon={schedule.status === 'active' ? Pause : Play}
                            label={t(schedule.status === 'active' ? 'schedules.card.pause' : 'schedules.card.resume')}
                            accessibilityLabel={named(schedule.status === 'active' ? 'schedules.card.pause' : 'schedules.card.resume')}
                            onPress={onToggleStatus}
                            testID={`schedule-toggle-${schedule.name}`}
                        />
                        <Stack flex={1} />
                        <IconButton locked={pc}
                            icon={Ellipsis}
                            size="sm"
                            label={t('row.moreActions', { title: schedule.name })}
                            onPress={() => setMenuOpen(true)}
                            testID={`schedule-more-${schedule.name}`}
                        />
                    </Row>
                </LockGroup>
                <Disclosure title={t('schedules.history')} accessibilityLabel={named('schedules.history')} open={historyOpen} onToggle={() => setHistoryOpen((open) => !open)}>
                    <Stack gap="sm">
                        {history.isPending ? <Text tone="muted">{t('schedules.historyLoading')}</Text> : null}
                        {history.isError ? <Notice tone="danger" message={describeHttpFailure(history.error, t).text} detail={describeHttpFailure(history.error, t).detail} /> : null}
                        {history.data && runs.length === 0 ? <Text tone="muted">{t('schedules.historyEmpty')}</Text> : null}
                        {runs.map((run) => (
                            <Stack key={run.id} gap="xs">
                                <Text role="label" tone="muted">
                                    {when((say, locale) => formatTime(run.executed_at, say, now, locale))}
                                </Text>
                                <RunOutcome run={run} onOpenUnreadImages={onOpenUnreadImages} />
                            </Stack>
                        ))}
                    </Stack>
                </Disclosure>
            </Stack>
            <ActionSheet open={menuOpen} onClose={() => setMenuOpen(false)} actions={menuActions} />
        </Surface>
    );
}
