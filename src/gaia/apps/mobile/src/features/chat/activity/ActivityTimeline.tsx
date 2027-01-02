// Copyright(C) 2026 Advanced Micro Devices, Inc. All rights reserved.
// SPDX-License-Identifier: MIT

import type { AgentStep } from '@webui/types';
import {
    AUTO_APPROVAL, FILTER_MIN_TOOL_ROWS, allCallsFailed, autoApprovalMode, finalGlyphSpot, foldThoughts, isKept, isTurnError, isWarning, matchesStepFilter, shownWhenDone, stagedRows, stepsSummary, thoughtDurations,
    thoughtLabel, toTimeline, type ActivityRow, type StepStatusFilter,
} from '@webui/utils/agentActivity.core';
import type { EyesGlyph } from '@webui/utils/gaiaEyes';
import { warningText } from '@webui/utils/streamSteps.core';
import { serverMessageText } from '@webui/utils/failedTurn';
import { localizeLiveStatus, localizeNarration } from '@webui/utils/liveStatus';
import { useEffect, useMemo, useState } from 'react';
import { View } from 'react-native';

import { useT } from '@/i18n/useT';
import { AnimatedRow, AnimatedRows, Disclosure, Icon, Notice, Row, ScrollBox, Stack, Swap, Text, FirstLine, useTheme } from '@/ui';
import { TITLE_MAX_FONT_SCALE } from '@/ui/theme/a11y';
import { Ban, Check, CircleAlert, FolderLock, ShieldAlert, ShieldHalf } from '@/ui/icons';

import { LiveEyes, SettledGlyph } from '../eyes/Eyes';
import { withoutSpokenTags } from '../messages/spokenLead';
import { QuietNote } from '../QuietNote';
import { PHONE_DURATION } from './footerText';
import { PlanChecklist } from './PlanChecklist';
import { PolicyAlert } from './PolicyAlert';
import { StepFilter } from './StepFilter';
import { ToolStepRow } from './ToolStepRow';

export interface ActivityTimelineProps {
    steps: readonly AgentStep[];
    /** The turn is running: its newest stretch stays open and tool calls time themselves. */
    running?: boolean;
    awaitingUser?: boolean;
    /** The answer so far, so a note it repeats isn't shown twice. */
    answer?: string;
    /** What GAIA's eyes settle on for this reply; shown in place of the last folded summary's check mark. */
    finalGlyph?: EyesGlyph;
    /** The turn ended short of an answer (stopped, failed), so the stage it was on isn't ticked. */
    stoppedShort?: boolean;
}

/** A run of this many open steps or more scrolls in a window instead of pushing the chat down. */
const STEPS_WINDOW_MIN_ROWS = 8;
/** About seven step rows. */
const STEPS_WINDOW_HEIGHT = 7 * 44;

/** Wall-clock milliseconds, ticking once a second while `ticking`. */
function useNow(ticking: boolean): number {
    const [now, setNow] = useState(() => Date.now());
    useEffect(() => {
        if (!ticking) return undefined;
        const timer = setInterval(() => setNow(Date.now()), 1000);
        return () => clearInterval(timer);
    }, [ticking]);
    return now;
}

/** Each chip's look and words, by the mode that ran the calls (the PC's APPROVED_CHIP). */
const APPROVED_CHIP = {
    full: { icon: ShieldAlert, label: 'activity.autoApproved', text: 'live.fullAccessAuto' },
    auto: { icon: ShieldHalf, label: 'activity.autoModeApproved', text: 'live.autoModeAuto' },
    workspace: { icon: FolderLock, label: 'activity.workspaceApproved', text: 'live.workspaceAuto' },
} as const;

/** One chip for a group's calls that Full access, Auto or Workspace ran without asking, instead of a line before each. */
function AutoApprovedChip({ rows, mode }: { rows: ActivityRow[]; mode: keyof typeof APPROVED_CHIP }) {
    const t = useT();
    const ran = rows.filter((r) => autoApprovalMode(r) === mode);
    if (ran.length === 0) return null;
    const { icon, label, text } = APPROVED_CHIP[mode];
    return (
        <QuietNote
            icon={icon}
            label={t.plural(label, ran.length)}
            text={t(text, { action: '' }).trim()}
            testID={`auto-approved-${mode}`}
        >
            <Stack gap="xs">
                {ran.map((r) => (
                    <Text key={r.id} role="caption" dir="auto">
                        {localizeNarration(t, AUTO_APPROVAL.exec(r.label)?.[2] ?? '')}
                    </Text>
                ))}
            </Stack>
        </QuietNote>
    );
}

function AutoApprovedNote({ rows }: { rows: ActivityRow[] }) {
    return (
        <>
            <AutoApprovedChip rows={rows} mode="full" />
            <AutoApprovedChip rows={rows} mode="auto" />
            <AutoApprovedChip rows={rows} mode="workspace" />
        </>
    );
}

function WarningStep({ step }: { step: ActivityRow }) {
    const t = useT();
    const [open, setOpen] = useState(false);
    return (
        <Notice tone="warning" message={warningText(step.key, step.params, localizeLiveStatus(t, step.label), t)}>
            {step.detail ? (
                <Disclosure title={t('failedTurn.details')} open={open} onToggle={() => setOpen((v) => !v)} headerTestID="step-warning-details-toggle">
                    <Text role="caption" tone="muted" dir="ltr" selectable testID="step-warning-details-text">
                        {step.detail}
                    </Text>
                </Disclosure>
            ) : null}
        </Notice>
    );
}

function Thought({ step, live, durationMs, now, testID }: { step: ActivityRow; live: boolean; durationMs?: number; now: number; testID?: string }) {
    const t = useT();
    const [open, setOpen] = useState(false);
    const text = (step.detail ?? '').trim();
    if (!text) return null;
    return (
        <Disclosure title={thoughtLabel(live, live ? now - step.timestamp : durationMs, t, PHONE_DURATION)} leading={live ? <LiveEyes phase="think" /> : <SettledGlyph glyph="brain" />} open={open} onToggle={() => setOpen((v) => !v)} headerTestID={testID}>
            <Text role="label" dir="auto" tone="secondary">
                {text}
            </Text>
        </Disclosure>
    );
}

/** What the agent did during a reply: its notes and steps, the finished stretches folded to one line. */
export function ActivityTimeline({ steps, running = false, awaitingUser = false, answer, finalGlyph = 'brain', stoppedShort = false }: ActivityTimelineProps) {
    const t = useT();
    const { space } = useTheme();
    const [openGroups, setOpenGroups] = useState<ReadonlyMap<number, boolean>>(new Map());
    const [nameFilter, setNameFilter] = useState('');
    const [statusFilter, setStatusFilter] = useState<StepStatusFilter>('all');
    const mutable = useMemo(() => [...steps], [steps]);
    const rows = useMemo(() => stagedRows(mutable, running, stoppedShort), [mutable, running, stoppedShort]);
    const timeline = useMemo(() => toTimeline(rows, answer), [rows, answer]);
    const durations = useMemo(() => thoughtDurations(mutable), [mutable]);
    const now = useNow(running);
    const spot = useMemo(() => finalGlyphSpot(rows, timeline, running), [rows, timeline, running]);
    const livePlan = running ? [...rows].reverse().find((s) => s.type === 'plan' && s.planSteps?.length) : undefined;

    const renderRow = (row: ActivityRow) => {
        const index = rows.findIndex((r) => r.id === row.id);
        switch (row.type) {
            case 'thinking':
                return <Thought key={row.id} step={row} live={running && !!row.active} durationMs={durations.get(row.id)} now={now} testID={`step-thought-${index}`} />;
            case 'tool':
                return (
                    <AnimatedRow key={row.id}>
                        <ToolStepRow step={row} now={now} awaitingUser={running && awaitingUser} testID={`step-row-${index}`} thoughtTestID={`step-thought-${index}`} />
                    </AnimatedRow>
                );
            case 'plan':
                return row === livePlan ? null : <PlanChecklist key={row.id} step={row} />;
            case 'status':
                if (autoApprovalMode(row)) return null;
                return row.kept ? (
                    <Row key={row.id} gap="sm" align="start" accessibilityRole="text" testID="kept-step">
                        <FirstLine role="label">
                            <Icon icon={Check} size="sm" tone="success" />
                        </FirstLine>
                        <Stack flex={1}>
                            <Text role="label" dir="auto" tone="secondary">
                                {localizeLiveStatus(t, row.label)}
                            </Text>
                        </Stack>
                    </Row>
                ) : (
                    <WarningStep key={row.id} step={row} />
                );
            case 'error':
                return <Notice key={row.id} tone="danger" message={row.detail ? serverMessageText(t, row.detail) : row.label || t('activity.errorOccurred')} />;
            case 'policy_alert':
                return <PolicyAlert key={row.id} step={row} />;
            default:
                return null;
        }
    };

    const lastIndex = timeline.length - 1;
    const visibleRows = (list: ActivityRow[]) =>
        foldThoughts(list.filter((r) => (shownWhenDone(r) || isWarning(r) || isKept(r)) && !(r.type === 'plan' && r === livePlan)));
    const keep = (r: ActivityRow) => matchesStepFilter(r, nameFilter, statusFilter, t);
    // Calls in the runs that are open; folded runs and lone rows have nothing to sift.
    const openCalls = timeline.reduce((n, item, i) => {
        if (item.kind !== 'steps') return n;
        const live = running && i === lastIndex;
        const visible = visibleRows(item.rows);
        if (visible.length < 2 && !live) return n;
        const open = openGroups.get(item.id) ?? (live || visible.some(isTurnError));
        return open ? n + visible.filter((r) => r.type === 'tool').length : n;
    }, 0);
    if (rows.length === 0) return null;

    return (
        <Stack gap="xs" testID="activity-timeline">
            {timeline.map((item, i) => {
                if (item.kind === 'note') {
                    return (
                        <Text key={item.row.id} role="label" dir="auto" tone="secondary">
                            {withoutSpokenTags(item.row.detail ?? '')}
                        </Text>
                    );
                }
                const live = running && i === lastIndex;
                const visible = visibleRows(item.rows);
                if (visible.length === 0) return null;
                // A lone row is already one line; folding it would only add a tap.
                if (visible.length === 1 && !live) {
                    return keep(visible[0]!) ? (
                        <Stack key={item.id} gap="xs">
                            {renderRow(visible[0]!)}
                            <AutoApprovedNote rows={item.rows} />
                        </Stack>
                    ) : null;
                }
                const open = openGroups.get(item.id) ?? (live || visible.some(isTurnError));
                const shown = visible.filter(keep);
                const summary = stepsSummary(visible, t, !running && !stoppedShort);
                const settled = i === lastIndex && spot.summary && finalGlyph !== 'brain' ? finalGlyph : null;
                const leading = visible.some(isTurnError) ? (
                    <Icon icon={CircleAlert} size="sm" tone="danger" />
                ) : allCallsFailed(visible) ? (
                    <Icon icon={CircleAlert} size="sm" tone="danger" />
                ) : visible.some((r) => r.type === 'tool' && (r.declined || r.refused || r.autoDeclined || r.skipped)) ? (
                    <Icon icon={Ban} size="sm" tone="muted" />
                ) : settled ? (
                    <SettledGlyph glyph={settled} />
                ) : (
                    <Icon icon={Check} size="sm" tone="success" />
                );
                return (
                    <Stack key={item.id}>
                        <Swap keyed={live}>
                            {live ? null : (
                                <Disclosure
                                    title={summary}
                                    leading={leading}
                                    open={open}
                                    onToggle={() => setOpenGroups((prev) => new Map(prev).set(item.id, !open))}
                                    testID="steps-summary"
                                    // A long step name at the largest sizes is otherwise split across lines.
                                    maxScale={TITLE_MAX_FONT_SCALE}
                                />
                            )}
                        </Swap>
                        {open ? (
                            live || shown.length >= STEPS_WINDOW_MIN_ROWS ? (
                                <Stack gap="xs" paddingX="md">
                                    {/* iOS skips a ScrollView's label, so a 1 pt heading names the window for VoiceOver. */}
                                    <View accessible accessibilityRole="header" accessibilityLabel={t('activity.stepsWindow')} style={{ width: 1, height: 1 }} testID="steps-window-name" />
                                    <ScrollBox bordered={false} maxHeight={STEPS_WINDOW_HEIGHT} stickToEnd={live} hint accessibilityLabel={t('activity.stepsWindow')} testID="steps-window">
                                        <AnimatedRows style={{ gap: space.xs }}>{shown.filter((r) => !isTurnError(r)).map(renderRow)}</AnimatedRows>
                                    </ScrollBox>
                                    {shown.filter(isTurnError).map(renderRow)}
                                </Stack>
                            ) : (
                                <Stack paddingX="md">
                                    <AnimatedRows>{shown.map(renderRow)}</AnimatedRows>
                                </Stack>
                            )
                        ) : (
                            visible.filter(isWarning).map(renderRow)
                        )}
                        <AutoApprovedNote rows={item.rows} />
                    </Stack>
                );
            })}
            {livePlan ? <PlanChecklist step={livePlan} /> : null}
            {!running && openCalls >= FILTER_MIN_TOOL_ROWS ? (
                <StepFilter name={nameFilter} status={statusFilter} onName={setNameFilter} onStatus={setStatusFilter} />
            ) : null}
        </Stack>
    );
}
