// Copyright(C) 2026 Advanced Micro Devices, Inc. All rights reserved.
// SPDX-License-Identifier: MIT

import { useRef, useState, type ComponentRef, type ReactNode } from 'react';
import type { TextInput } from 'react-native';

import { testHeading } from '@webui/components/setup/testHeading.core';
import { isolate } from '@webui/i18n/registry';
import type { SetupTest } from '@webui/types';

import { requireClient, useCancelSetup, useGaiaClient, useHasAgentChoice, useRedownloadSetupModel, useStartSetup } from '@/data';
import { useLowDiskDownload } from '@/features/model/useLowDiskDownload';
import { AgentRecovery } from '@/features/new-chat/AgentRecovery';
import { failureLine } from '@/features/settings/panes/model/agentText';
import { useTypeFirst } from '@/features/states/useTypeFirst';
import { isPcRefusal, PcOnlyNotice } from '@/features/settings/PcOnlyNotice';
import { describeHttpFailure, useT, type Translate } from '@/i18n/useT';
import { Button, Card, Disclosure, Icon, Ltr, Notice, ProgressLine, Row, Spinner, Stack, Text, TextField, Presence } from '@/ui';
import { Check, Clock, Minus, X } from '@/ui/icons';

import { testHead } from '../heads';
import { SetupFooter } from '../SetupFooter';
import { StepHead } from '../SetupHead';
import type { SetupStepContext } from '../SetupScreen';
import { useConfirmSheet } from '../sheets/ConfirmSheet';
import { serverKeyFailure, useSaveServerKey } from './serverKey';
import { onNative, redownloadBody, rerunOptions, testView, whyKey } from './testView';

type Shown = SetupTest['state'] | 'waiting';

const TONE = { passed: 'success', failed: 'danger', skipped: 'muted', waiting: 'muted', running: 'secondary' } as const;

function Mark({ state }: { state: Shown }) {
    if (state === 'running') return <Spinner />;
    const icon = state === 'passed' ? Check : state === 'failed' ? X : state === 'skipped' ? Minus : Clock;
    return <Icon icon={icon} size="sm" tone={TONE[state]} />;
}

function resultText(row: SetupTest, t: Translate): string {
    if (row.state === 'running') return t('setup.test.running');
    if (row.state === 'failed') return t('setup.test.failed');
    if (row.state === 'skipped') return t('setup.test.skipped');
    return row.seconds != null ? t('setup.test.passedIn', { seconds: isolate(String(Math.round(row.seconds)), 'ltr') }) : t('setup.test.passed');
}

function Details({ text, open, onToggle }: { text: string; open: boolean; onToggle: () => void }) {
    const t = useT();
    return (
        <Disclosure title={t('setup.progress.details')} open={open} onToggle={onToggle}>
            <Ltr>{text}</Ltr>
        </Disclosure>
    );
}

function ResultRow({ state, label, subject, value, why, said, error }: {
    state: Shown;
    label: string;
    subject?: string;
    value: string;
    why?: string;
    /** The agent's own words, in view: they say what to fix. */
    said?: ReactNode;
    error?: string | null;
}) {
    const [open, setOpen] = useState(false);
    return (
        <Row gap="sm" align="start">
            <Mark state={state} />
            <Stack flex={1} gap="xs">
                <Text weight="medium">{label}</Text>
                {subject ? <Ltr>{subject}</Ltr> : null}
                <Text role="caption" tone={state === 'failed' ? 'danger' : 'secondary'}>{value}</Text>
                {why ? <Text role="caption">{why}</Text> : null}
                {said}
                {error ? <Details text={error} open={open} onToggle={() => setOpen((o) => !o)} /> : null}
            </Stack>
        </Row>
    );
}

/** The user's own server refused GAIA's key: its admin key, saved for that server, then the tests run again. */
function AdminKeyForm({ busy, onSubmit }: { busy: boolean; onSubmit: (key: string) => void }) {
    const t = useT();
    const [key, setKey] = useState('');
    const typeFirst = useTypeFirst(key, t('formNeed.adminKey'));
    const keyField = useRef<ComponentRef<typeof TextInput>>(null);
    const send = () => {
        const typed = key.trim();
        if (!typed) {
            if (busy) return;
            typeFirst.flag();
            keyField.current?.focus();
            return;
        }
        setKey('');
        onSubmit(typed);
    };
    return (
        <Stack gap="sm" testID="setup-test-admin-key">
            <TextField
                value={key}
                onChangeText={setKey}
                label={t('setup.fail.adminKey')}
                placeholder={t.bare('setup.fail.adminKey')}
                secret
                returnKeyType="go"
                onSubmitEditing={send}
                disabled={busy}
                inputRef={keyField}
                error={typeFirst.error}
                errorTone={typeFirst.tone}
                testID="setup-test-admin-key-field"
            />
            <Button label={t('setup.test.useAdminKey')} variant="primary" busy={busy} disabled={busy} wrap onPress={send} testID="setup-test-admin-key-use" />
        </Stack>
    );
}

/** The fourth step: each job runs for real, and setup is ready only when they pass. */
export function TestStep({ ctx }: { ctx: SetupStepContext }) {
    const t = useT();
    const run = ctx.run && !ctx.run.server_only ? ctx.run : null;
    const catalog = ctx.plan?.catalog ?? [];
    const cancel = useCancelSetup();
    const start = useStartSetup();
    const { sendAsking, sheet: lowDiskSheet } = useLowDiskDownload();
    const redownload = useRedownloadSetupModel(sendAsking);
    const { ask, sheet } = useConfirmSheet();
    const [errorOpen, setErrorOpen] = useState(false);
    const client = useGaiaClient();
    const [switching, setSwitching] = useState(false);
    const [recoveryBusy, setRecoveryBusy] = useState(false);
    const [switchError, setSwitchError] = useState<{ text: string; detail?: string } | null>(null);
    const [switchPcOnly, setSwitchPcOnly] = useState(false);
    const saveKey = useSaveServerKey();
    const [keyError, setKeyError] = useState<unknown>(null);

    const canRedownload = ctx.plan?.lemonade.mode !== 'external';
    const view = run ? testView(run, catalog, canRedownload) : null;
    const twoAgents = useHasAgentChoice(view?.nativeFailed === true);
    if (!run || !view) return <StepHead head={testHead(null, null)} />;

    const cloud = !!run.skip_chat_model;
    const offerOther = view.nativeFailed && !view.recovery && twoAgents;
    const nameOf = (id: string) => catalog.find((e) => e.id === id)?.name ?? id;
    const actionError = [start, redownload, cancel].find((m) => m.isError)?.error;
    const busy = start.isPending || redownload.isPending || switching || saveKey.isPending;
    const askKey = view.refused && ctx.plan?.lemonade.mode === 'external';
    const rowErrors = view.rows.some((r) => r.error === run.error);

    // The model passed its own tests; run them again on the Python agent, and switch only if that agent can start.
    const finishOnPython = async () => {
        setSwitching(true);
        setSwitchError(null);
        setSwitchPcOnly(false);
        try {
            const api = requireClient(client);
            const listing = await api.getAgentPrograms();
            if (listing.programs.find((p) => p.id === 'gaiapy')?.installed !== true) {
                setSwitchError({ text: t.compose((say) => say('newChat.agent.switchFailed', { error: say('newChat.agent.pythonMissing', { name: say('setup.agent.gaiacpp') }) })) });
                return;
            }
            await api.updateSettings({ flagship_agent: 'gaiapy' });
            start.mutate({ options: rerunOptions(run, catalog) });
        } catch (err) {
            if (isPcRefusal(err)) setSwitchPcOnly(true);
            else setSwitchError(failureLine('newChat.agent.switchFailed', err, t));
        } finally {
            setSwitching(false);
        }
    };

    const sendAdminKey = async (key: string) => {
        setKeyError(null);
        try {
            await saveKey.save(key);
            start.mutate({ options: rerunOptions(run, catalog) });
        } catch (err) {
            setKeyError(err);
        }
    };

    const downloadAgain = async (id: string) => {
        const size = catalog.find((e) => e.id === id)?.full_size_gb;
        const name = nameOf(id);
        const yes = await ask({
            title: t('setup.redownload.title', { name }),
            body: [redownloadBody(t, name, size ?? null)],
            confirmLabel: t('setup.redownload.confirm'),
            cancelLabel: t('setup.redownload.keep'),
            danger: true,
        });
        if (yes) redownload.mutate(id);
    };

    let footer = null;
    if (run.state === 'verifying') {
        footer = <Button label={t('setup.progress.cancel')} busy={cancel.isPending} onPress={() => cancel.mutate()} />;
    } else if (view.stopped) {
        footer = (
            <>
                {view.modelAtFault && !cloud ? (
                    <Button label={t('setup.test.chooseAnother')} disabled={busy} wrap onPress={() => ctx.goTo('plan')} />
                ) : null}
                <Button
                    label={t('setup.test.tryAgain')}
                    variant={view.broken.length || view.recovery || offerOther ? 'secondary' : 'primary'}
                    busy={start.isPending}
                    disabled={redownload.isPending || switching || (view.recovery !== null && recoveryBusy)}
                    wrap
                    onPress={() => start.mutate({ options: rerunOptions(run, catalog) })}
                />
                <Presence show={offerOther}>
                    <Button label={t('setup.test.finishOnPython')} variant="primary" wrap busy={switching} disabled={start.isPending} onPress={() => void finishOnPython()} testID="setup-test-finish-python" />
                </Presence>
                {view.broken.map((id) => (
                    <Button
                        key={id}
                        variant="primary"
                        wrap
                        busy={redownload.isPending}
                        disabled={start.isPending}
                        label={view.broken.length === 1 ? t('setup.test.downloadItAgain') : t('setup.test.downloadAgain', { name: nameOf(id) })}
                        onPress={() => void downloadAgain(id)}
                    />
                ))}
            </>
        );
    }

    return (
        <Stack gap="md">
            <StepHead head={testHead(run, testHeading(run, catalog))} />
            <Card>
                <Stack gap="md" accessibilityRole="summary">
                    <ProgressLine
                        value={view.finished / view.total}
                        label={t('setup.test.count', { done: String(view.finished), total: String(view.total) })}
                    />
                    <Ltr>{`${view.percent}%`}</Ltr>
                    <Stack gap="sm">
                        {view.rows.map((r) => (
                            <ResultRow
                                key={`${r.job}:${r.subject ?? ''}`}
                                state={r.state}
                                label={t(`setup.test.job.${r.job}`)}
                                subject={r.subject ? nameOf(r.subject) : undefined}
                                value={resultText(r, t)}
                                why={r.error ? (onNative(r) ? t('setup.test.why.agentNative') : t(whyKey(r, canRedownload))) : undefined}
                                said={onNative(r) && r.agent_error && !r.agent_problem ? (
                                    <Stack gap="xs">
                                        <Text role="caption">{t('setup.test.agentSaid')}</Text>
                                        <Text role="caption" tone="muted" mono dir="ltr" align="ltr" selectable>{r.agent_error}</Text>
                                    </Stack>
                                ) : undefined}
                                error={r.error}
                            />
                        ))}
                        {view.waiting.map((job) =>
                            job === 'agent' && view.agentNotInstalled ? (
                                <ResultRow key={job} state="failed" label={t(`setup.test.job.${job}`)} value={t('setup.test.failed')} why={t(view.agentWhy)} />
                            ) : (
                                <ResultRow
                                    key={job}
                                    state={job === view.startingJob ? 'running' : 'waiting'}
                                    label={t(`setup.test.job.${job}`)}
                                    value={t(job === view.startingJob ? 'setup.test.starting' : 'setup.test.waiting')}
                                />
                            ),
                        )}
                    </Stack>
                </Stack>
            </Card>
            {view.recovery ? (
                <AgentRecovery problem={view.recovery} answeredAt={start.isError ? start.submittedAt : 0} onRetry={() => start.mutate({ options: rerunOptions(run, catalog) })} onBusy={setRecoveryBusy} nested />
            ) : null}
            {view.lead && !view.recovery ? <Presence show kind="height"><Notice tone={run.state === 'cancelled' ? 'info' : 'danger'} message={t(view.lead)} /></Presence> : null}
            {askKey ? <AdminKeyForm busy={busy} onSubmit={(key) => void sendAdminKey(key)} /> : null}
            {keyError ? <Presence show kind="height"><Notice tone="danger" message={serverKeyFailure(keyError, t).text} detail={serverKeyFailure(keyError, t).detail} testID="setup-test-admin-key-error" /></Presence> : null}
            <Presence show={offerOther} kind="height"><Text role="caption" tone="secondary">{t('setup.agent.hint')}</Text></Presence>
            {switchError ? <Presence show kind="height"><Notice tone="danger" message={switchError.text} detail={switchError.detail} /></Presence> : null}
            {switchPcOnly ? <PcOnlyNotice testID="setup-test-switch-pc-only" /> : null}
            {view.stopped && run.error && !rowErrors ? (
                <Details text={run.error} open={errorOpen} onToggle={() => setErrorOpen((o) => !o)} />
            ) : null}
            {actionError ? <Presence show kind="height"><Notice tone="danger" message={describeHttpFailure(actionError, t).text} detail={describeHttpFailure(actionError, t).detail} /></Presence> : null}
            {footer ? <SetupFooter>{footer}</SetupFooter> : null}
            {sheet}
            {lowDiskSheet}
        </Stack>
    );
}
