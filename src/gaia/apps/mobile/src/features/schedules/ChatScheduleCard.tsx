// Copyright(C) 2026 Advanced Micro Devices, Inc. All rights reserved.
// SPDX-License-Identifier: MIT

import type { MessageKey, Say } from '@webui/i18n/registry';

import type { Automation } from '@/api/client.types';
import { useT } from '@/i18n/useT';
import { Badge, Button, Icon, Row, Stack, Surface, Text, FirstLine } from '@/ui';
import { TITLE_MAX_FONT_SCALE } from '@/ui/theme/a11y';
import { Bot, Clock, Pause, Play, Trash2 } from '@/ui/icons';

import { everyPhrase } from '@/features/settings/panes/automationText';
import { dateLocale, translator } from '@webui/i18n/translator';
import { automationRepeatPhrase } from '@webui/utils/automationSchedule.core';
import { formatTime, nextRunLine } from '@webui/utils/scheduleText.core';
import { useNeedsPc } from '@/features/states/useNeedsPc';

/** The store's epoch seconds as the ISO string the schedule formatters read; null for never. */
function epochIso(seconds: number): string | null {
    return seconds > 0 ? new Date(seconds * 1000).toISOString() : null;
}

function kindKey(item: Automation): MessageKey {
    return item.heartbeat ? 'settings.automations.kind.heartbeat' : (`settings.automations.kind.${item.kind}` as MessageKey);
}

export interface ChatScheduleCardProps {
    item: Automation;
    now: Date;
    onTogglePaused: () => void;
    onDelete: () => void;
}

/** A reminder or automation GAIA set up when asked in chat, shown beside the schedules as the desktop does. */
export function ChatScheduleCard({ item, now, onTogglePaused, onDelete }: ChatScheduleCardProps) {
    const pc = useNeedsPc();
    const t = useT();
    const detail = item.say || item.prompt;
    const repeat =
        item.every_seconds > 0
            ? ((item.days ? automationRepeatPhrase(item, t) : null) ?? t.compose((say, code) => everyPhrase(item.every_seconds, say, code) ?? ''))
            : null;
    const when = (fmt: (say: Say, locale: string | undefined) => string) => t.compose((say, code) => fmt(say, dateLocale(translator(code))));
    const named = (key: MessageKey) => t('mobileApp.a11y.named', { action: t(key), name: item.name });
    const statusLabel = t(item.paused ? 'schedules.status.paused' : 'schedules.status.active');

    return (
        <Surface tone="secondary" radius="sm" border padding="md" testID={`chat-schedule-${item.id}`}>
            <Stack gap="sm">
                <Row gap="sm" wrap>
                    <Stack flex={1}>
                        <Text role="ui" weight="semibold" dir="auto" numberOfLines={1} maxScale={TITLE_MAX_FONT_SCALE}>
                            {item.name}
                        </Text>
                    </Stack>
                    <Badge label={statusLabel.charAt(0).toLocaleUpperCase(t.locale) + statusLabel.slice(1)} tone={item.paused ? 'warning' : 'success'} />
                </Row>
                <Stack testID={`chat-schedule-origin-${item.id}`} accessible accessibilityLabel={`${t(kindKey(item))}. ${t('schedules.fromChat')}`}>
                    <Row align="start" gap="xs">
                        <FirstLine role="label">
                            <Icon icon={Bot} size="sm" tone="muted" />
                        </FirstLine>
                        <Text role="label" tone="muted">
                            {t(kindKey(item))}
                        </Text>
                    </Row>
                </Stack>
                {detail ? (
                    <Text role="label" tone="secondary" dir="auto" numberOfLines={3}>
                        {detail}
                    </Text>
                ) : null}
                <Row gap="md" wrap>
                    {repeat ? (
                        <Row align="start" gap="xs">
                            <FirstLine role="label">
                                <Icon icon={Clock} size="sm" tone="muted" />
                            </FirstLine>
                            <Text role="label" tone="muted">
                                {repeat}
                            </Text>
                        </Row>
                    ) : null}
                    <Text role="label" tone="muted">
                        {t('schedules.card.runs', { n: item.runs })}
                    </Text>
                    <Text role="label" tone="muted">
                        {when((say, locale) => say('schedules.card.last', { when: formatTime(epochIso(item.last_run_at), say, now, locale) }))}
                    </Text>
                    <Text role="label" tone="muted">
                        {when((say, locale) =>
                            item.paused ? say('schedules.card.next', { when: say('schedules.status.paused') }) : nextRunLine(epochIso(item.next_at), now, say, locale),
                        )}
                    </Text>
                </Row>
                {item.failures > 0 ? (
                    <Text role="label" tone="danger">
                        {t.plural('settings.automations.failing', item.failures)}
                    </Text>
                ) : null}
                <Row gap="xs" wrap>
                    <Button locked={pc}
                        size="sm"
                        icon={item.paused ? Play : Pause}
                        label={t(item.paused ? 'schedules.card.resume' : 'schedules.card.pause')}
                        accessibilityLabel={named(item.paused ? 'schedules.card.resume' : 'schedules.card.pause')}
                        onPress={onTogglePaused}
                        testID={`chat-schedule-toggle-${item.id}`}
                    />
                    <Button locked={pc} size="sm" variant="danger" icon={Trash2} label={t('schedules.card.delete')} accessibilityLabel={named('schedules.card.delete')} onPress={onDelete} testID={`chat-schedule-delete-${item.id}`} />
                </Row>
            </Stack>
        </Surface>
    );
}
