// Copyright(C) 2026 Advanced Micro Devices, Inc. All rights reserved.
// SPDX-License-Identifier: MIT

import { useEffect, useState, type ReactNode } from 'react';

import { formatFitGb, formatSize, ltrIn } from '@webui/components/setup/format';
import { planAgentLabel } from '@webui/components/setup/jobModels.core';
import { cantRunHere, catalogOf, initialSelection, tooBig } from '@webui/components/setup/selection';
import type { SetupCatalogEntry, SetupComponent, SetupPlan, SetupRunStatus } from '@webui/types';

import type { SetupRunOptions } from '@/api/client.types';

import { GaiaApiError } from '@/api/errors';
import { useAgentPrograms, useApplyTestedBackend, useCloudProviders, useHasAgentChoice, useSetupPlan, useSetupPreflight, useStartSetup } from '@/data';
import { PcVoiceGroup } from '@/features/voice/PcVoiceGroup';
import { describeHttpFailure, useLocaleCode, useT, type Translate } from '@/i18n/useT';
import { Button, Card, Disclosure, Ltr, Notice, Pressable, Row, Spinner, Stack, Text, FirstLine, Presence } from '@/ui';
import { joinLines } from '@/ui/text/catalogForms';

import { planHead } from '../heads';
import { SetupFooter } from '../SetupFooter';
import { StepHead } from '../SetupHead';
import type { SetupStepContext } from '../SetupScreen';
import { noFitAsk } from '../sheets/setupConfirm';
import { AgentWait } from './AgentWait';
import { cloudIsBlocked, planReasons, planView, startOptions, type PlanView } from './plan';
import { usePlanOpeners } from './planOpeners';
import { isPcVoice, tooBigText } from './modelsView';
import { usePlanSelection } from './planSelection';
import { useAgentPick } from './agentPick';
import { useAgentFirst } from './useAgentFirst';

type Where = 'local' | 'cloud';
type ContentState = 'active' | 'done' | 'failed' | undefined;

/** The block's sentence: the PC is short of disk for GAIA itself, or it can't run GAIA. */
function blockedText(view: PlanView, t: Translate, locale: string): string {
    const d = view.diskShort;
    if (!d) return t('setup.blocked');
    return t('setup.blockedDisk', {
        need: ltrIn(locale, formatSize(d.need_gb)),
        free: ltrIn(locale, formatSize(d.free_gb)),
        freeUp: ltrIn(locale, formatSize(d.free_up_gb)),
        drive: ltrIn(locale, d.path),
    });
}

/** A choice card: a radio row that names it, and what it offers below. */
export function RadioCard({ where, picked, disabled, label, onPick, children, name }: {
    where: Where;
    picked: boolean;
    disabled: boolean;
    label: string;
    name: string;
    onPick: (w: Where) => void;
    children: ReactNode;
}) {
    return (
        <Card accessibilityLabel={label} testID={`plan-card-${where}`}>
            <Stack gap="sm">
                <Pressable
                    onPress={() => onPick(where)}
                    disabled={disabled}
                    accessibilityRole="radio"
                    accessibilityLabel={name}
                    aria-checked={picked}
                >
                    <Row gap="sm">
                        <Text tone={picked ? 'accent' : 'muted'}>{picked ? '●' : '○'}</Text>
                        <Stack flex={1}>
                            <Text role="ui" weight="semibold" tone={disabled && !picked ? 'muted' : 'primary'}>{name}</Text>
                        </Stack>
                    </Row>
                </Pressable>
                {children}
            </Stack>
        </Card>
    );
}

export function Reasons({ items }: { items: string[] }) {
    return (
        <Stack gap="xs">
            {items.map((line) => (
                <Row key={line} gap="sm" align="start">
                    <Text tone="muted">•</Text>
                    <Stack flex={1}>
                        <Text role="label" tone="secondary">{line}</Text>
                    </Stack>
                </Row>
            ))}
        </Stack>
    );
}

function Fact({ label, children }: { label: string; children: string }) {
    return (
        <Row gap="sm" justify="between">
            <Text role="label" tone="secondary">{label}</Text>
            <Ltr>{children}</Ltr>
        </Row>
    );
}

function stateText(c: SetupComponent, state: ContentState, t: Translate, modelFailed: boolean): string {
    if (state === 'active') return t('setup.contents.working');
    if (state === 'done') return t('setup.contents.ready');
    if (state === 'failed') return t('setup.contents.failed');
    if (c.installed) return t('setup.contents.alreadyHere');
    // It starts after the models: say so, or a failed model leaves it waiting for no stated reason.
    return modelFailed ? t('setup.contents.waitingOnModels') : t('setup.contents.waiting');
}

const sizeLine = (gb: number | null, t: Translate) => (gb == null ? <Text>{t('setup.contents.sizeOnDownload')}</Text> : <Ltr>{formatSize(gb)}</Ltr>);

/** Everything that comes to this PC: what, how big, and from where. */
export function Contents({ plan, run, models }: { plan: SetupPlan; run: SetupRunStatus | null; models: SetupCatalogEntry[] }) {
    const t = useT();
    const locale = useLocaleCode();
    const ended = run != null && run.state !== 'running' && run.state !== 'verifying';
    const modelFailed = (run?.models ?? []).some((m) => m.state === 'failed');
    const modelRow = (e: SetupCatalogEntry) => (
        <Stack key={e.id} gap="xs">
            <Text role="ui" weight="medium" dir="ltr">{e.name}</Text>
            <Text role="caption" tone="secondary">{joinLines(e.roles.map((role) => t(`setup.purpose.${role}`)), ' · ')}</Text>
            {e.source ? <Text role="caption" tone="muted">{`${t('setup.contents.from')} ${e.source}`}</Text> : null}
            {sizeLine(e.size_gb, t)}
        </Stack>
    );
    const voiceModels = models.filter(isPcVoice);
    return (
        <Stack gap="md">
            {(plan.components ?? []).map((c) => {
                const reported = run?.components?.[c.id] as ContentState;
                const state = reported === 'active' && ended ? undefined : reported;
                return (
                    <Stack key={c.id} gap="xs">
                        <Text role="ui" weight="medium">{t(`setup.component.${c.id}`)}</Text>
                        <Text role="caption" tone="secondary">{t(`setup.component.${c.id}Note`)}</Text>
                        {c.bundled ? (
                            <Text role="caption" tone="muted">{t('setup.contents.bundled')}</Text>
                        ) : (
                            <Text role="caption" tone="muted">{`${t('setup.contents.from')} ${ltrIn(locale, c.source ?? '')}`}</Text>
                        )}
                        <Row gap="sm" wrap align="center">
                            {sizeLine(c.size_gb, t)}
                            <Text role="caption" tone="secondary">{stateText(c, state ?? (c.installed ? 'done' : undefined), t, modelFailed)}</Text>
                        </Row>
                    </Stack>
                );
            })}
            {models.filter((e) => !isPcVoice(e)).map(modelRow)}
            {voiceModels.length > 0 ? <PcVoiceGroup testID="contents-pc-voice">{voiceModels.map(modelRow)}</PcVoiceGroup> : null}
        </Stack>
    );
}

/** "Agent: Full-featured · Change": shown only where the PC has a second agent to pick; Change opens Customize at its agent picker. */
function AgentLine({ disabled, cloud = false }: { disabled: boolean; cloud?: boolean }) {
    const t = useT();
    const { openAgent: openCustomize, openAgentOnly } = usePlanOpeners();
    const openAgent = cloud ? openAgentOnly : openCustomize;
    const { pick } = useAgentPick();
    const label = planAgentLabel(useAgentPrograms().data, pick?.id);
    const choice = useHasAgentChoice();
    return (
        <Presence show={choice && label !== null} kind="height">
            <Row gap="sm" wrap align="center">
                {label ? <Text role="label" tone="secondary" testID="plan-agent">{t.compose((say) => say('setup.plan.agent', { name: say(label) }))}</Text> : null}
                {openAgent ? (
                    <Button variant="ghost" size="sm" label={t('setup.plan.agentChange')} accessibilityLabel={t('setup.plan.agentChangeAria')} disabled={disabled} onPress={openAgent} testID="plan-agent-change" />
                ) : null}
            </Row>
        </Presence>
    );
}

function LocalCard({ view, chatChosen, picked, disabled, onPick }: {
    view: PlanView;
    chatChosen: boolean;
    picked: boolean;
    disabled: boolean;
    onPick: (w: Where) => void;
}) {
    const t = useT();
    const locale = useLocaleCode();
    const { chat } = view;
    const reasons = planReasons(view, chatChosen, t, locale);
    const after = view.totals.afterGb;
    return (
        <RadioCard
            where="local"
            picked={picked}
            disabled={disabled}
            label={t('setup.plan.label')}
            name={t(view.remote ? 'setup.plan.runRemote' : 'setup.plan.run', { name: chat?.name ?? '' })}
            onPick={onPick}
        >
            <Text role="caption" tone="accent">{chatChosen ? t('setup.plan.yours') : t(view.remote ? 'setup.plan.recommendedRemote' : 'setup.plan.recommended')}</Text>
            <Stack gap="xs">
                <Fact label={t('setup.summary.download')}>{formatSize(view.totals.downloadGb ?? 0)}</Fact>
                {chat?.need_gb != null ? <Fact label={t('setup.plan.memoryNeeded')}>{formatFitGb(chat.need_gb)}</Fact> : null}
                <Row gap="sm" justify="between">
                    <Text role="label" tone="secondary">{t('setup.plan.runsOn')}</Text>
                    <Text role="label" dir="ltr">{view.onNpu ? t('setup.checks.npu') : view.gpuName ?? t('setup.plan.cpu')}</Text>
                </Row>
                <Fact label={t('setup.plan.diskAfter')}>{after != null ? formatSize(Math.max(0, after)) : '\u2014'}</Fact>
            </Stack>
            <Reasons items={reasons} />
            {picked ? <AgentLine disabled={disabled} /> : null}
            {view.pending.length > 0 ? <Text role="caption" tone="muted">{t('setup.plan.cancelAnytime')}</Text> : null}
        </RadioCard>
    );
}

function CloudCard({ blocked, picked, disabled, onPick }: { blocked: boolean; picked: boolean; disabled: boolean; onPick: (w: Where) => void }) {
    const t = useT();
    return (
        <RadioCard where="cloud" picked={picked} disabled={disabled || blocked} label={t('setup.plan.cloudLabel')} name={t('setup.plan.cloud')} onPick={onPick}>
            {blocked ? (
                <Text role="caption" tone="muted">{t('settings.privacy.localOnlyBlocked')}</Text>
            ) : (
                <Reasons items={[t('setup.plan.cloudWhy.stillLocal'), t('setup.plan.cloudWhy.key'), t('setup.plan.cloudWhy.sent')]} />
            )}
            {picked && !blocked ? <AgentLine disabled={disabled} cloud /> : null}
        </RadioCard>
    );
}

/** The "Your setup" step: this PC or the cloud, what downloads, and the way on to the run. */
export function PlanStep({ ctx }: { ctx: SetupStepContext }) {
    const t = useT();
    const locale = useLocaleCode();
    const openers = usePlanOpeners();
    const planQuery = useSetupPlan();
    const plan = ctx.plan ?? planQuery.data;
    const hardware = useSetupPreflight();
    const preflight = hardware.data;
    const cloudBlocked = cloudIsBlocked(useCloudProviders().data?.providers);
    const start = useStartSetup();
    const backend = useApplyTestedBackend();
    const { selection, setSelection, keepTrying } = usePlanSelection();
    const agent = useAgentFirst();
    const [where, setWhere] = useState<Where>('local');
    const [listOpen, setListOpen] = useState(false);
    const [detailsOpen, setDetailsOpen] = useState(false);
    const [cantRunText, setCantRunText] = useState<string | null>(null);

    // The plan seeds the selection once, from what is planned and on disk.
    useEffect(() => {
        if (plan?.catalog && plan.lemonade.reachable && !selection) setSelection(initialSelection(plan));
    }, [plan, selection, setSelection]);

    const goStart = (options?: SetupRunOptions) => start.mutate({ options, skipChatModel: false }, { onSuccess: () => ctx.startedRun() });
    // A local setup puts llama.cpp on the tested backend first; a refusal there stops the run.
    const goLocal = (options: SetupRunOptions) => backend.mutate(undefined, { onSuccess: () => goStart(options) });
    const startError = backend.error ?? start.error;

    if (!plan && planQuery.error) {
        return (
            <Stack gap="md">
                <Notice tone="danger" message={describeHttpFailure(planQuery.error, t).text} detail={describeHttpFailure(planQuery.error, t).detail} />
                <SetupFooter>
                    <Button variant="secondary" label={t('setup.models.useRecommended')} disabled={start.isPending} onPress={() => goStart({ keepTrying })} />
                    <Button variant="primary" label={t('setup.tryAgain')} onPress={() => void planQuery.refetch()} />
                </SetupFooter>
                <Text role="caption" tone="secondary">{t('setup.models.useRecommendedNote')}</Text>
                {startError ? <StartError error={startError} /> : null}
            </Stack>
        );
    }
    if (!plan || !selection) {
        return (
            <Row align="start" gap="sm">
                <FirstLine>
                    <Spinner size="sm" />
                </FirstLine>
                <Text tone="secondary">{t('setup.check.lede')}</Text>
            </Row>
        );
    }

    const view = planView(plan, selection, preflight);
    const { short } = view;
    const picked: Where = cloudBlocked ? 'local' : where;
    const cloud = picked === 'cloud';
    const busy = start.isPending || backend.isPending;
    // An agent picked on Customize is had and saved first, so setup's test chat talks to it.
    const proceed = (acknowledgeLowDisk: boolean) => void agent.begin(() => goLocal(startOptions(plan, selection, acknowledgeLowDisk, keepTrying)));
    const lowDiskThenGo = () => {
        if (short && openers.confirmLowDisk) openers.confirmLowDisk(short, proceed);
        else proceed(false);
    };
    const onContinue = () => {
        if (cloud) {
            openers.openKey?.();
            return;
        }
        setCantRunText(null);
        const big = tooBig(catalogOf(plan), selection).filter((e) => !e.downloaded || e.id === selection.defaultChat);
        // Nothing here can run it: no confirm can make it work, so it blocks the download.
        const cantRun = big.find(cantRunHere);
        if (cantRun) {
            const key = cantRun.id === selection.defaultChat ? 'setup.models.cantRun.chat' : 'setup.models.cantRun.other';
            setCantRunText(t(key, { name: cantRun.name, why: tooBigText(cantRun, t, locale) }));
            return;
        }
        const request = noFitAsk(big, t, locale);
        if (request && openers.confirmNoFit) openers.confirmNoFit(request, lowDiskThenGo);
        else lowDiskThenGo();
    };

    const head = planHead({
        chat: view.chat,
        chatChosen: selection.chatChosen,
        blocked: view.blocked,
        diskShort: !!view.diskShort,
        short: !!short,
        remote: view.remote,
    });
    if (agent.held) {
        return (
            <Stack gap="md">
                <StepHead head={head} />
                <AgentWait agent={agent} />
            </Stack>
        );
    }

    return (
        <Stack gap="md">
            <StepHead head={head} />

            <LocalCard view={view} chatChosen={selection.chatChosen} picked={!cloud} disabled={ctx.locked} onPick={setWhere} />
            <CloudCard blocked={cloudBlocked} picked={cloud} disabled={ctx.locked} onPick={setWhere} />

            {view.blocked ? (
                <Stack gap="sm">
                    <Notice
                        tone="danger"
                        message={blockedText(view, t, locale)}
                        action={{ label: t('setup.unknown.retry'), onPress: () => { void hardware.refetch(); void planQuery.refetch(); } }}
                    />
                    <Disclosure title={t('setup.progress.details')} open={detailsOpen} onToggle={() => setDetailsOpen(!detailsOpen)}>
                        <Text role="caption" mono dir="ltr" align="ltr" selectable>{view.blockers.join('\n')}</Text>
                    </Disclosure>
                </Stack>
            ) : null}
            {planQuery.error ? (
                <Presence show kind="height">
                <Notice
                    tone="danger"
                    message={t('setup.plan.refreshFailed')}
                    detail={describeHttpFailure(planQuery.error, t).detail}
                    action={{ label: t('setup.tryAgain'), onPress: () => void planQuery.refetch() }}
                />
                </Presence>
            ) : null}
            {short && !cloud ? (
                <Presence show kind="height">
                    <Notice
                        tone="danger"
                        message={t('setup.summary.short', {
                            need: ltrIn(locale, formatSize(short.needGb)),
                            free: ltrIn(locale, formatSize(short.freeGb)),
                            drive: t('setup.summary.theDrive'),
                            freeUp: ltrIn(locale, formatSize(short.freeUpGb)),
                        })}
                    />
                </Presence>
            ) : null}
            {cantRunText && !cloud ? <Presence show kind="height"><Notice tone="danger" message={cantRunText} /></Presence> : null}
            {startError ? <StartError error={startError} /> : null}

            {cloud ? null : (
                <Disclosure title={t('setup.plan.whatDownloads')} open={listOpen} onToggle={() => setListOpen(!listOpen)}>
                    <Contents plan={plan} run={ctx.run} models={view.pending} />
                </Disclosure>
            )}

            <SetupFooter>
                {cloud || !openers.openModels ? <Row /> : <Button variant="secondary" label={t('setup.plan.customize')} disabled={busy || ctx.locked} onPress={openers.openModels} />}
                <Button
                    variant="primary"
                    label={cloud ? t('setup.continue') : view.pending.length ? t('setup.plan.start') : t('setup.plan.startNoDownload')}
                    busy={busy}
                    disabled={ctx.locked || busy || (!cloud && view.blocked)}
                    onPress={onContinue}
                />
            </SetupFooter>
        </Stack>
    );
}

/** A refused start: the PC's own 403 says the change is made there, anything else in the shared words. */
function StartError({ error }: { error: Error }) {
    const t = useT();
    if (error instanceof GaiaApiError && error.status === 403) return <Notice tone="info" message={t('setup.plan.pcOnly')} />;
    return <Notice tone="danger" message={describeHttpFailure(error, t).text} detail={describeHttpFailure(error, t).detail} />;
}
