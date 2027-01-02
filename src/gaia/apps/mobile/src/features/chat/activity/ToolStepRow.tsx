// Copyright(C) 2026 Advanced Micro Devices, Inc. All rights reserved.
// SPDX-License-Identifier: MIT

import type { AgentStep } from '@webui/types';
import {
    failureText, formatElapsed, formatToolLatency, readableArgRows, stepInput, stepResultText, toolRowText, thoughtLabel, type ActivityRow,
} from '@webui/utils/agentActivity.core';
import { isolate } from '@webui/i18n/registry';
import { eyesPhase } from '@webui/utils/gaiaEyes';
import { useState } from 'react';
import { ScrollView } from 'react-native';

import { useT } from '@/i18n/useT';
import { useEnsureModel } from '@/data';
import { Disclosure, Icon, Notice, PathText, Presence, Row, ScrollBox, Stack, Surface, Text } from '@/ui';
import { Ban, CircleAlert } from '@/ui/icons';

import { LiveEyes } from '../eyes/Eyes';
import { CodeBlock } from '../markdown/CodeBlock';
import { ChunksView, FileListView } from './SourceLists';
import { keepStepNames } from './stepNames';
import { TerminalOutput } from './TerminalOutput';

/** The desktop's small-caps section label (mono, uppercase). */
function SectionLabel({ label }: { label: string }) {
    return (
        <Text role="caption" tone="muted" weight="medium" mono>
            {label.toLocaleUpperCase()}
        </Text>
    );
}

function Section({ label, children }: { label: string; children: React.ReactNode }) {
    return (
        <Stack gap="xs">
            <SectionLabel label={label} />
            {children}
        </Stack>
    );
}

function Box({ children, testID }: { children: React.ReactNode; testID?: string }) {
    return (
        <Surface tone="secondary" radius="sm" padding="sm" border testID={testID}>
            {children}
        </Surface>
    );
}

const OUTPUT_MAX_HEIGHT = 240;

/** The quiet "Details" toggle: the tool's name, its arguments, and how a command ended. */
function StepDetails({ step, t }: { step: AgentStep; t: ReturnType<typeof useT> }) {
    const [open, setOpen] = useState(false);
    const cmd = step.commandOutput;
    return (
        <Disclosure title={t('activity.details')} open={open} onToggle={() => setOpen((v) => !v)}>
            <Stack gap="sm">
                <Row gap="sm" wrap>
                    <SectionLabel label={t('activity.detail.tool')} />
                    <Text role="label" mono code>
                        {step.tool || t('activity.policy.unknownTool')}
                    </Text>
                    {step.mcpServer ? (
                        <Text role="caption" dir="auto" tone="muted">
                            {t('activity.detail.via', { server: step.mcpServer })}
                        </Text>
                    ) : null}
                </Row>
                {step.detail && !cmd ? (
                    <Stack gap="xs" testID="step-arguments">
                        {readableArgRows(step).map((row, i) => (
                            <Text key={i} role="label" mono dir="auto" selectable>
                                {row.key !== undefined ? `${row.key}: ${row.value}` : row.value}
                            </Text>
                        ))}
                    </Stack>
                ) : null}
                {cmd && (cmd.cwd || cmd.durationSeconds != null || cmd.returnCode !== 0) ? (
                    <Row gap="sm" wrap>
                        {cmd.cwd ? <PathText role="caption" tone="muted" mono>{cmd.cwd}</PathText> : null}
                        {cmd.durationSeconds != null ? <Text role="caption" tone="muted" mono dir="ltr">{`${cmd.durationSeconds.toFixed(1)}s`}</Text> : null}
                        {cmd.returnCode !== 0 ? (
                            <Text role="caption" tone={cmd.expectedExit ? 'muted' : 'danger'} testID="step-exit">
                                {t.bare('activity.exit', { code: cmd.returnCode })}
                            </Text>
                        ) : null}
                    </Row>
                ) : null}
            </Stack>
        </Disclosure>
    );
}

function Output({ step, t }: { step: AgentStep; t: ReturnType<typeof useT> }) {
    const cmd = step.commandOutput;
    if (cmd) {
        return <TerminalOutput output={cmd} />;
    }
    if (step.mcpOutput) {
        return (
            <Stack gap="xs">
                <ScrollBox maxHeight={OUTPUT_MAX_HEIGHT}>
                    <CodeBlock lang="" code={step.mcpOutput.text} streaming={false} />
                </ScrollBox>
                {step.mcpOutput.truncated ? <Text role="caption" tone="muted">{t('activity.truncated')}</Text> : null}
            </Stack>
        );
    }
    if (!step.result || step.declined || step.needsModel === 'vision') return null;
    return (
        <Box testID="step-result-box">
            <ScrollView style={{ maxHeight: OUTPUT_MAX_HEIGHT }} nestedScrollEnabled testID="step-result-scroll">
                <Text role="label" mono dir="auto" tone={step.success === false ? 'danger' : 'primary'} selectable testID="step-result">
                    {stepResultText(step.result, t)}
                </Text>
            </ScrollView>
        </Box>
    );
}

export interface ToolStepRowProps {
    step: ActivityRow;
    /** The turn is waiting on the person: a running call hasn't started. */
    awaitingUser?: boolean;
    /** Wall-clock ms, for a running call's timer. */
    now: number;
    testID?: string;
    /** Test ID of the folded thought's text inside the open row. */
    thoughtTestID?: string;
}

/** One tool call: a line that opens to its tool, arguments and output. */
export function ToolStepRow({ step, awaitingUser = false, now, testID, thoughtTestID }: ToolStepRowProps) {
    const t = useT();
    const ensureModel = useEnsureModel();
    const [open, setOpen] = useState(false);
    const waiting = !!step.active && awaitingUser;
    const line = waiting ? t('activity.waiting') : toolRowText(step, t);
    const count = step.count ?? 1;
    const notRun = (!!step.declined || !!step.timedOut || !!step.refused || !!step.autoDeclined || !!step.skipped) && !step.active;
    // Cut off by the end of the turn: no outcome and no longer running (the row says "didn't finish").
    const interrupted = !step.active && step.success == null && !step.result && !notRun;
    const input = stepInput(step);
    const exitCode = step.commandOutput && step.commandOutput.returnCode !== 0 ? step.commandOutput.returnCode : null;
    // A shell step's exit code is under Details.
    const failure =
        step.success === false && step.result && !notRun && step.needsModel !== 'vision' && exitCode === null ? failureText(step, t) : '';
    const timing = waiting
        ? ''
        : step.active
          ? formatElapsed((now - step.timestamp) / 1000)
          : step.latencyMs != null
            ? formatToolLatency(step.latencyMs)
            : '';

    const trailing = (
        <Row gap="sm">
            {count > 1 ? (
                <Text role="caption" tone="muted" accessibilityLabel={t('activity.identicalCalls', { n: count })}>
                    {`×${count}`}
                </Text>
            ) : null}
            {timing ? (
                <Text role="caption" tone="muted">
                    {isolate(timing, 'ltr')}
                </Text>
            ) : null}
        </Row>
    );
    const leading =
        step.active ? (
            <LiveEyes phase={waiting ? 'wait' : eyesPhase(toolRowText(step), false)} />
        ) : notRun ? (
            <Icon icon={Ban} size="sm" tone="muted" />
        ) : interrupted ? (
            <Icon icon={CircleAlert} size="sm" tone="muted" />
        ) : step.success === false ? (
            <Icon icon={CircleAlert} size="sm" tone="danger" />
        ) : null;

    // After every toolRowText call: writing the line again would drop the marks.
    keepStepNames(line, step);

    return (
        <Stack>
            <Disclosure title={line} open={open} onToggle={() => setOpen((v) => !v)} leading={leading} trailing={trailing} headerTestID={testID}
                hint={failure || null} hintDanger accessibilityLabel={failure ? `${line}. ${failure}` : undefined}
            >
                <Stack gap="sm">
                    {step.thought?.detail ? (
                        <Section label={thoughtLabel(false, undefined, t)}>
                            <Text role="label" dir="auto" tone="secondary" testID={thoughtTestID}>
                                {step.thought.detail.trim()}
                            </Text>
                        </Section>
                    ) : null}
                    {input ? (
                        <Text role="label" mono dir="ltr" align="ltr" selectable testID="step-input">
                            {input}
                        </Text>
                    ) : null}
                    <Output step={step} t={t} />
                    {step.retrievalChunks && step.retrievalChunks.length > 0 ? <ChunksView chunks={step.retrievalChunks} /> : null}
                    {step.fileList && step.fileList.files.length > 0 ? <FileListView fileList={step.fileList} /> : null}
                    <StepDetails step={step} t={t} />
                </Stack>
            </Disclosure>
            <Presence show={step.needsModel === 'vision' && !step.active} kind="height">
                <Notice
                    tone="info"
                    message={t('activity.visionNeeded')}
                    action={{ label: t('activity.getVisionModel'), onPress: () => void ensureModel('vision') }}
                    testID="vision-offer"
                />
            </Presence>
        </Stack>
    );
}
