// Copyright(C) 2026 Advanced Micro Devices, Inc. All rights reserved.
// SPDX-License-Identifier: MIT

import type { InferenceStats } from '@webui/types';
import type { TurnEnding } from '@webui/utils/turnEnding.core';
import { useState } from 'react';

import { useLocalModels, useModelDisplayName } from '@/data';
import { useT, type Translate } from '@/i18n/useT';
import { Disclosure, Ltr, Notice, Presence, Stack, Text } from '@/ui';

import { answerFooterText } from './footerText';

export interface AnswerFooterProps {
    latencyMs?: number;
    stats?: InferenceStats;
    ended?: TurnEnding;
    /** Show the stats line; off by default, opened per reply from its menu or for every reply in Settings. */
    showStats?: boolean;
}

/** The stats line a reply's menu can open: its summary, else null when there is nothing to show. */
export function answerStatsLine(latencyMs: number | undefined, stats: InferenceStats | undefined, ended: TurnEnding | undefined, t: Translate): string | null {
    const { summary, exact } = answerFooterText(latencyMs, stats, ended, t);
    if (!summary && exact.length === 0 && !stats?.route?.model) return null;
    return summary ?? t('answer.details');
}

/** Under a finished answer: how long it took and where, with the exact numbers one tap away. */
export function AnswerFooter({ latencyMs, stats, ended, showStats = false }: AnswerFooterProps) {
    const t = useT();
    // Loads the Local list once, so the line names a model as the model menu does.
    useLocalModels(true);
    const modelName = useModelDisplayName();
    const [open, setOpen] = useState(false);
    const { summary, exact } = answerFooterText(latencyMs, stats, ended, t);
    // A retried answer names its own model elsewhere, so the router's pick is not shown.
    const route = stats?.retried ? undefined : stats?.route;
    const notice = stats?.route?.degraded && stats.route.notice ? stats.route.notice : null;
    if (!summary && exact.length === 0 && !route?.model && !notice) return null;
    const stat = !!summary || exact.length > 0 || !!route?.model;
    return (
        <Stack gap="xs">
            <Presence show={showStats && stat} kind="height">
            <Stack gap="xs">
            {route?.model ? (
                <Text role="caption" tone="muted" testID="answer-route">
                    <Ltr>{modelName(route.model)}</Ltr>
                </Text>
            ) : null}
            {stat ? (
                <Disclosure title={summary ?? t('answer.details')} open={open} onToggle={() => setOpen((v) => !v)} testID="answer-footer" headerTestID="answer-footer-toggle">
                    <Stack gap="xs">
                        {route?.model ? (
                            <Text role="caption" tone="muted">
                                {t('msg.route', { reason: '' }).trim()}
                            </Text>
                        ) : null}
                        {route?.model && route.reason ? (
                            <Text role="caption" tone="muted" dir="ltr" align="start" testID="answer-route-reason">
                                {route.reason}
                            </Text>
                        ) : null}
                        {exact.map((line) => (
                            <Text key={line} role="caption" tone="muted">
                                {line}
                            </Text>
                        ))}
                    </Stack>
                </Disclosure>
            ) : null}
            </Stack>
            </Presence>
            <Presence show={!!notice} kind="height">
                {notice ? <Notice tone="warning" message={notice} testID="answer-route-notice" /> : null}
            </Presence>
        </Stack>
    );
}
