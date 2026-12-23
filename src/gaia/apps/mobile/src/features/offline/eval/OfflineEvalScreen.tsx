// Copyright(C) 2026 Advanced Micro Devices, Inc. All rights reserved.
// SPDX-License-Identifier: MIT

import { useEffect, useMemo, useRef, useState } from 'react';
import { AccessibilityInfo, Platform } from 'react-native';

import { isolate } from '@webui/i18n/registry';

import { shareFile } from '@/features/share/shareFile';
import { describeError, useT, type Translate } from '@/i18n/useT';
import { Button, Card, FirstLine, Icon, ListRow, Notice, Presence, ProgressLine, Row, Screen, Stack, Text } from '@/ui';
import { CircleAlert, CircleCheck } from '@/ui/icons';

import type { OfflineTelemetry } from '../../../../optional-modules/gaia-offline-engine';
import { useConfirmSheet } from '../../setup/sheets/ConfirmSheet';
import { SettingsHeader } from '../../settings/SettingsHeader';
import { fitReason, modelFit } from '../deviceFit';
import { etaText } from '../downloadText';
import { OFFLINE_MODEL_KEYS, OFFLINE_MODELS, type OfflineModelKey } from '../modelFiles';
import { offlineTaskSet, type OfflineTaskSet } from '../offlineEvalTasks';
import { offlineNative, useOfflineStore } from '../offlineStore';
import { PhoneModelGroup } from '../PhoneModelGroup';
import { ExportMissing, shareEvalExport } from './evalExport';
import { doneCount, isComplete, LOW_BATTERY, remainingSeconds, type EvalPauseReason, type SavedEvalRun } from './evalRun';
import { evalTiming, useOfflineEvalStore, type EvalError } from './evalRunner';

const PAUSE_KEY: Record<EvalPauseReason, `mobileApp.dev.offlineEval.pause.${EvalPauseReason}`> = {
    thermal: 'mobileApp.dev.offlineEval.pause.thermal',
    battery: 'mobileApp.dev.offlineEval.pause.battery',
    lowPower: 'mobileApp.dev.offlineEval.pause.lowPower',
    background: 'mobileApp.dev.offlineEval.pause.background',
};

function percent(level: number): string {
    return isolate(`${Math.round(level * 100)}%`, 'ltr');
}

function pauseText(t: Translate, reason: EvalPauseReason): string {
    return reason === 'battery' ? t(PAUSE_KEY.battery, { level: percent(LOW_BATTERY) }) : t(PAUSE_KEY[reason]);
}

/** "Small (Qwen3.5 2B)". */
function modelLabel(t: Translate, key: OfflineModelKey): string {
    return t('mobileApp.dev.offlineEval.modelName', { size: t(key === 'small' ? 'mobileApp.offline.picker.small' : 'mobileApp.offline.picker.large'), name: isolate(OFFLINE_MODELS[key].name, 'ltr') });
}

function errorText(t: Translate, error: EvalError): string {
    if (error.kind === 'load') return error.reason ? t('mobileApp.dev.offlineEval.loadFailed', { reason: isolate(error.reason, 'ltr') }) : t('mobileApp.dev.offlineEval.loadNoRoom');
    return t('mobileApp.dev.offlineEval.failed', { reason: isolate(error.reason, 'ltr') });
}

/** Re-renders every `ms` while `on`, for the clocks on screen. */
function useNow(on: boolean, ms = 1000): number {
    const [now, setNow] = useState(() => Date.now());
    useEffect(() => {
        if (!on) return undefined;
        const timer = setInterval(() => setNow(Date.now()), ms);
        return () => clearInterval(timer);
    }, [on, ms]);
    return now;
}

/** The phone's heat, battery and Low Power Mode, read again while the screen is open; an error is shown, never guessed past. */
function useTelemetry(): { telemetry: OfflineTelemetry | null; problem: string | null } {
    const [state, setState] = useState<{ telemetry: OfflineTelemetry | null; problem: string | null }>({ telemetry: null, problem: null });
    useEffect(() => {
        const read = () => {
            try {
                setState({ telemetry: offlineNative().telemetry(), problem: null });
            } catch (error) {
                setState({ telemetry: null, problem: error instanceof Error ? error.message : String(error) });
            }
        };
        read();
        const timer = setInterval(read, evalTiming.pollMs);
        return () => clearInterval(timer);
    }, []);
    return state;
}

function CheckLine({ ok, text, testID }: { ok: boolean; text: string; testID: string }) {
    return (
        <Row gap="sm" align="start" testID={testID}>
            <FirstLine role="label">
                <Icon icon={ok ? CircleCheck : CircleAlert} size="sm" tone={ok ? 'success' : 'warning'} />
            </FirstLine>
            <Stack flex={1}>
                <Text role="label" tone={ok ? 'secondary' : 'warning'}>{text}</Text>
            </Stack>
        </Row>
    );
}

/** The model this run uses, and whether it is on the phone and fits. Change model lists every model, offered or not, with its download. */
function ModelLine({ modelKey, onChangeModel, problem }: { modelKey: OfflineModelKey; onChangeModel: (key: OfflineModelKey) => void; problem: string | null }) {
    const t = useT();
    const [picking, setPicking] = useState(false);
    return (
        <Stack gap="xs">
            <Text role="ui" weight="medium" testID="offline-eval-model">{t('mobileApp.dev.offlineEval.model', { model: modelLabel(t, modelKey) })}</Text>
            {problem ? <Text role="caption" tone="warning" testID="offline-eval-model-problem">{problem}</Text> : null}
            {picking ? (
                <Presence show kind="height">
                    <PhoneModelGroup
                        keys={OFFLINE_MODEL_KEYS}
                        current={modelKey}
                        onChoose={(key) => {
                            setPicking(false);
                            onChangeModel(key);
                        }}
                    />
                </Presence>
            ) : (
                <Row>
                    <Button label={t('mobileApp.dev.offlineEval.changeModel')} variant="secondary" size="sm" onPress={() => setPicking(true)} testID="offline-eval-change-model" />
                </Row>
            )}
        </Stack>
    );
}

function Before({ tasks, modelKey, saved, onChangeModel }: { tasks: OfflineTaskSet; modelKey: OfflineModelKey; saved: SavedEvalRun | null; onChangeModel: (key: OfflineModelKey) => void }) {
    const t = useT();
    const { ask, sheet } = useConfirmSheet();
    const chatOpen = useOfflineStore((s) => s.phase !== 'closed');
    const device = useOfflineStore((s) => s.device);
    const download = useOfflineStore((s) => s.models[modelKey].download);
    const { telemetry, problem } = useTelemetry();
    const model = OFFLINE_MODELS[modelKey];
    const n = tasks.tasks.length;
    const done = saved ? doneCount(saved) : 0;
    const fit = modelFit(model, { ...device, freeBytes: null }, download);
    const notReady = download?.phase !== 'ready' ? t('mobileApp.dev.offlineEval.notDownloaded', { model: modelLabel(t, modelKey) }) : fitReason(t, model, fit);
    const start = (fresh: boolean) => void useOfflineEvalStore.getState().start(modelKey, fresh);
    const startOver = async () => {
        const ok = await ask({
            title: t('mobileApp.dev.offlineEval.startOverTitle'),
            body: [t('mobileApp.dev.offlineEval.startOverBody', { done: isolate(String(done), 'ltr') })],
            confirmLabel: t('mobileApp.dev.offlineEval.startOver'),
            cancelLabel: t('mobileApp.dev.offlineEval.keepResults'),
            danger: true,
        });
        if (ok) start(true);
    };
    const plugged = telemetry ? telemetry.batteryState === 'charging' || telemetry.batteryState === 'full' : null;
    return (
        <Stack gap="lg">
            <ModelLine modelKey={modelKey} onChangeModel={onChangeModel} problem={notReady} />
            <Text role="label" tone="secondary" testID="offline-eval-estimate">
                {t('mobileApp.dev.offlineEval.estimate', { n: isolate(String(n), 'ltr'), estimate: etaText(remainingSeconds(saved, tasks, modelKey), t) })}
            </Text>
            <Card padding="lg">
                <Stack gap="sm">
                    <Presence show={!!problem} kind="height">{problem ? <Notice tone="danger" message={t('mobileApp.dev.offlineEval.failed', { reason: isolate(problem, 'ltr') })} testID="offline-eval-telemetry-failed" /> : null}</Presence>
                    {plugged === null ? null : <CheckLine ok={plugged} text={t(plugged ? 'mobileApp.dev.offlineEval.check.plugged' : 'mobileApp.dev.offlineEval.check.unplugged')} testID="offline-eval-check-plugged" />}
                    {telemetry ? <CheckLine ok={!telemetry.lowPower} text={t(telemetry.lowPower ? 'mobileApp.dev.offlineEval.check.lowPowerOn' : 'mobileApp.dev.offlineEval.check.lowPowerOff')} testID="offline-eval-check-low-power" /> : null}
                    {chatOpen ? <CheckLine ok={false} text={t('mobileApp.dev.offlineEval.check.chatEnds')} testID="offline-eval-check-chat" /> : null}
                </Stack>
            </Card>
            {done > 0 ? (
                <Stack gap="sm">
                    <Button label={t('mobileApp.dev.offlineEval.resume', { done: isolate(String(done), 'ltr'), n: isolate(String(n), 'ltr') })} full disabled={!!notReady} onPress={() => start(false)} testID="offline-eval-resume" />
                    <Row>
                        <Button label={t('mobileApp.dev.offlineEval.startOver')} variant="secondary" disabled={!!notReady} onPress={() => void startOver()} testID="offline-eval-start-over" />
                    </Row>
                </Stack>
            ) : (
                <Button label={t(chatOpen ? 'mobileApp.dev.offlineEval.startEndChat' : 'mobileApp.dev.offlineEval.start')} full disabled={!!notReady} onPress={() => start(false)} testID="offline-eval-start" />
            )}
            {sheet}
        </Stack>
    );
}

function Running({ tasks, modelKey }: { tasks: OfflineTaskSet; modelKey: OfflineModelKey }) {
    const t = useT();
    const { ask, sheet } = useConfirmSheet();
    const phase = useOfflineEvalStore((s) => s.phase);
    const saved = useOfflineEvalStore((s) => s.saved);
    const live = useOfflineEvalStore((s) => s.live);
    const pause = useOfflineEvalStore((s) => s.pause);
    const lastRun = useOfflineEvalStore((s) => s.lastRun);
    const interrupted = useOfflineEvalStore((s) => s.interrupted);
    const { telemetry } = useTelemetry();
    const now = useNow(true);
    const n = tasks.tasks.length;
    const done = saved ? doneCount(saved) : 0;
    const index = live ? tasks.tasks.findIndex((task) => task.id === live.taskId) : -1;
    const task = index >= 0 ? tasks.tasks[index] : null;
    const num = (value: number) => isolate(String(value), 'ltr');
    const stop = async () => {
        const ok = await ask({ title: t('mobileApp.dev.offlineEval.stopTitle'), body: [t('mobileApp.dev.offlineEval.stopBody')], confirmLabel: t('mobileApp.dev.offlineEval.stop'), cancelLabel: t('mobileApp.dev.offlineEval.keepRunning') });
        if (ok) await useOfflineEvalStore.getState().stop();
    };
    const unplugged = telemetry?.batteryState === 'unplugged';
    // Finished attempts are in active_s; the one running now counts from its start.
    const elapsed = (saved?.active_s ?? 0) + (saved?.current && !pause ? Math.max(0, (now - Date.parse(saved.current.started_at)) / 1000) : 0);
    return (
        <Stack gap="lg">
            <Stack gap="xs">
                <ProgressLine value={done / n} accessibilityLabel={t('mobileApp.dev.offlineEval.progressLabel', { done: num(done), n: num(n) })} />
                {phase === 'starting' ? (
                    <Text role="ui" testID="offline-eval-starting">{t('mobileApp.dev.offlineEval.starting', { model: modelLabel(t, modelKey) })}</Text>
                ) : task && live ? (
                    <>
                        <Text role="ui" weight="medium" testID="offline-eval-progress">
                            {t('mobileApp.dev.offlineEval.progress', { task: num(index + 1), n: num(n), turn: num(live.turn), turns: num(task.turns.length) })}
                        </Text>
                        <Text role="caption" tone="muted" testID="offline-eval-task-id">{isolate(task.id, 'ltr')}</Text>
                    </>
                ) : null}
            </Stack>
            <Text role="label" tone="secondary" testID="offline-eval-clock">
                {t('mobileApp.dev.offlineEval.clock', { elapsed: etaText(elapsed, t), remaining: etaText(remainingSeconds(saved, tasks, modelKey), t) })}
            </Text>
            {lastRun ? (
                <Text role="caption" tone="muted" testID="offline-eval-last-turn">
                    {t('mobileApp.dev.offlineEval.lastTurn', {
                        speed: isolate(t.bare('usage.rate', { n: lastRun.decodeTokensPerSecond.toFixed(1) }), 'ltr'),
                        ttft: isolate(lastRun.ttftSeconds === null ? '–' : t.bare('answer.duration.sec', { n: lastRun.ttftSeconds.toFixed(1) }), 'ltr'),
                    })}
                </Text>
            ) : null}
            <Presence show={!!pause} kind="height">
                {pause ? (
                    <Notice tone="warning" title={pauseText(t, pause.reason)} message={t('mobileApp.dev.offlineEval.pausedFor', { time: etaText((now - pause.since) / 1000, t) })} testID="offline-eval-paused" />
                ) : null}
            </Presence>
            <Presence show={!!(interrupted && !pause)} kind="height">
                {interrupted && !pause ? (
                    <Notice
                        tone="info"
                        role="status"
                        message={t('mobileApp.dev.offlineEval.interrupted', { task: num(tasks.tasks.findIndex((x) => x.id === interrupted.taskId) + 1) })}
                        testID="offline-eval-interrupted"
                    />
                ) : null}
            </Presence>
            <Text role="caption" tone="secondary">{t('mobileApp.dev.offlineEval.awake')}</Text>
            {unplugged ? <Text role="caption" tone="warning" testID="offline-eval-unplugged">{t('mobileApp.dev.offlineEval.unplugged')}</Text> : null}
            <Row>
                <Button label={t('mobileApp.dev.offlineEval.stop')} variant="secondary" busy={phase === 'stopping'} disabled={phase === 'stopping'} onPress={() => void stop()} testID="offline-eval-stop" />
            </Row>
            {sheet}
        </Stack>
    );
}

function Done({ tasks, run, modelKey }: { tasks: OfflineTaskSet; run: SavedEvalRun; modelKey: OfflineModelKey }) {
    const t = useT();
    const { ask, sheet } = useConfirmSheet();
    const [problem, setProblem] = useState<string | null>(null);
    const [sharing, setSharing] = useState(false);
    const failures = tasks.tasks.flatMap((task) => {
        const result = run.results[task.id];
        return result?.status === 'INFRA_ERROR' ? [{ id: task.id, error: result.error ?? '' }] : [];
    });
    const n = tasks.tasks.length;
    const summary = [t('mobileApp.dev.offlineEval.done', { n: isolate(String(n), 'ltr') }), ...(failures.length > 0 ? [t('mobileApp.dev.offlineEval.doneFailed', { count: isolate(String(failures.length), 'ltr') })] : [])].join(' · ');
    const share = () => {
        setProblem(null);
        setSharing(true);
        shareEvalExport(run, tasks)
            .catch((error: unknown) =>
                setProblem(error instanceof ExportMissing ? t('mobileApp.dev.offlineEval.missing', { fields: isolate(error.fields.join(', '), 'ltr') }) : t('mobileApp.dev.offlineEval.shareFailed', { reason: isolate(describeError(error, t), 'ltr') })),
            )
            .finally(() => setSharing(false));
    };
    const shareLog = () => {
        setProblem(null);
        try {
            const url = useOfflineStore.getState().runLogUrl();
            if (!url) {
                setProblem(t('mobileApp.offline.runLog.none'));
                return;
            }
            shareFile(url).catch((error: unknown) => setProblem(t('mobileApp.offline.runLog.failed', { reason: isolate(describeError(error, t), 'ltr') })));
        } catch (error) {
            setProblem(t('mobileApp.offline.runLog.failed', { reason: isolate(describeError(error, t), 'ltr') }));
        }
    };
    const startOver = async () => {
        const ok = await ask({
            title: t('mobileApp.dev.offlineEval.startOverTitle'),
            body: [t('mobileApp.dev.offlineEval.startOverBody', { done: isolate(String(doneCount(run)), 'ltr') })],
            confirmLabel: t('mobileApp.dev.offlineEval.startOver'),
            cancelLabel: t('mobileApp.dev.offlineEval.keepResults'),
            danger: true,
        });
        if (ok) void useOfflineEvalStore.getState().start(modelKey, true);
    };
    return (
        <Stack gap="lg">
            <Text role="ui" weight="medium" testID="offline-eval-done">{summary}</Text>
            {failures.length > 0 ? (
                <Card padding="none">
                    {failures.map((f) => (
                        <ListRow key={f.id} title={isolate(f.id, 'ltr')} subtitle={isolate(f.error, 'ltr')} subtitleTone="danger" testID={`offline-eval-failure-${f.id}`} />
                    ))}
                </Card>
            ) : null}
            <Button label={t('mobileApp.dev.offlineEval.share')} full busy={sharing} onPress={share} testID="offline-eval-share" />
            <Row gap="sm" wrap>
                <Button label={t('mobileApp.offline.runLog.share')} variant="secondary" onPress={shareLog} testID="offline-eval-share-log" />
                <Button label={t('mobileApp.dev.offlineEval.startOver')} variant="ghost" onPress={() => void startOver()} testID="offline-eval-start-over" />
            </Row>
            <Presence show={!!problem} kind="height">{problem ? <Notice tone="danger" message={problem} testID="offline-eval-share-failed" /> : null}</Presence>
            {sheet}
        </Stack>
    );
}

/** Announces a pause and the resume after it to screen readers; Android's live region already reads the pause notice. */
function useAnnouncePauses(t: Translate) {
    const reason = useOfflineEvalStore((s) => s.pause?.reason ?? null);
    const last = useRef<EvalPauseReason | null>(null);
    useEffect(() => {
        if (reason && Platform.OS === 'ios') AccessibilityInfo.announceForAccessibility(pauseText(t, reason));
        if (!reason && last.current) AccessibilityInfo.announceForAccessibility(t('mobileApp.dev.offlineEval.resumed'));
        last.current = reason;
    }, [reason, t]);
}

/** Settings › Developer › Offline eval: runs the fixed task set on this phone, unattended, and shares the result for the Mac judge. */
export function OfflineEvalScreen({ onBack }: { onBack: () => void }) {
    const t = useT();
    const selected = useOfflineStore((s) => s.selected);
    const phase = useOfflineEvalStore((s) => s.phase);
    const saved = useOfflineEvalStore((s) => s.saved);
    const savedFor = useOfflineEvalStore((s) => s.model);
    // The eval picks its own model, so it can run one the picker doesn't offer (the Small model while it's off).
    const [chosen, setChosen] = useState<OfflineModelKey | null>(null);
    const modelKey = chosen ?? (phase !== 'idle' && savedFor ? savedFor : selected);
    const error = useOfflineEvalStore((s) => s.error);
    const tasks = useMemo<OfflineTaskSet | string>(() => {
        try {
            return offlineTaskSet();
        } catch (err) {
            return err instanceof Error ? err.message : String(err);
        }
    }, []);
    useAnnouncePauses(t);
    useEffect(() => {
        useOfflineStore.getState().followDownloads();
    }, []);
    useEffect(() => {
        if (useOfflineEvalStore.getState().phase === 'idle') void useOfflineEvalStore.getState().hydrate(modelKey);
    }, [modelKey]);
    // Leaving the screen stops the run; its progress is saved and Resume picks it up.
    useEffect(() => () => void useOfflineEvalStore.getState().stop(), []);

    const running = phase !== 'idle';
    const run = savedFor === modelKey ? saved : null;
    return (
        <Screen scroll banner={null} header={<SettingsHeader title={t('mobileApp.dev.offlineEval.title')} backLabel={t('setup.back')} onBack={onBack} />}>
            <Stack gap="lg" paddingX="gutter" paddingY="md">
                <Presence show={!!error} kind="height">{error ? <Notice tone="danger" message={errorText(t, error)} testID="offline-eval-error" /> : null}</Presence>
                {typeof tasks === 'string' ? (
                    <Presence show kind="height"><Notice tone="danger" message={t('mobileApp.dev.offlineEval.failed', { reason: isolate(tasks, 'ltr') })} testID="offline-eval-no-tasks" /></Presence>
                ) : running ? (
                    <Running tasks={tasks} modelKey={modelKey} />
                ) : run && isComplete(run, tasks) ? (
                    <Done tasks={tasks} run={run} modelKey={modelKey} />
                ) : (
                    <Before tasks={tasks} modelKey={modelKey} saved={run} onChangeModel={setChosen} />
                )}
            </Stack>
        </Screen>
    );
}
