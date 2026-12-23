// Copyright(C) 2026 Advanced Micro Devices, Inc. All rights reserved.
// SPDX-License-Identifier: MIT

import { useEffect, useMemo, useState } from 'react';

import { isolate } from '@webui/i18n/registry';

import { useT, type Translate } from '@/i18n/useT';
import { Button, Card, ChoiceList, Presence, ProgressLine, Row, Stack, Swap, Text } from '@/ui';

import type { OfflineModelStatus } from '../../../optional-modules/gaia-offline-engine';
import { useConfirmSheet } from '../setup/sheets/ConfirmSheet';
import { fitReason, modelFit } from './deviceFit';
import { downloadNotice } from './downloadNotify';
import { backgroundLine, size, spaceNeeded, statusLine } from './downloadText';
import { isModelKey, OFFLINE_MODELS, offeredModelKeys, type OfflineModelKey } from './modelFiles';
import { useOfflineStore } from './offlineStore';

/** What the engine needs in the model folder before it can load: the GGUF for the Small model, the checkpoint for the Large. */
function missingFiles(status: OfflineModelStatus, key: OfflineModelKey): string[] {
    if (key === 'small') return status.ggufs > 0 ? [] : ['*.gguf'];
    return [
        ...(status.hasConfig ? [] : ['config.json']),
        ...(status.hasTokenizer ? [] : ['tokenizer.json']),
        ...(status.hasChatTemplate ? [] : ['chat_template.jinja']),
        ...(status.shards > 0 ? [] : ['*.safetensors']),
    ];
}

function folderProblem(t: Translate, key: OfflineModelKey): string | null {
    try {
        const missing = missingFiles(useOfflineStore.getState().modelStatus(key), key);
        return missing.length > 0 ? t('mobileApp.offline.folder.incomplete', { files: isolate(missing.join(', '), 'ltr') }) : null;
    } catch (err) {
        return t('mobileApp.offline.failed', { reason: isolate(err instanceof Error ? err.message : String(err), 'ltr') });
    }
}

/**
 * The picker: the offered models (Small and Large, or Large alone while Small is off) as rows above the Model card. A model this phone can't hold stays on the list, disabled,
 * with the reason and real numbers under it; nothing is hidden and nothing is chosen for the person.
 */
export function OfflineModelPicker() {
    const t = useT();
    const selected = useOfflineStore((s) => s.selected);
    const device = useOfflineStore((s) => s.device);
    const models = useOfflineStore((s) => s.models);
    const loading = useOfflineStore((s) => s.phase === 'loading');
    const options = offeredModelKeys().map((key) => {
        const model = OFFLINE_MODELS[key];
        const fit = modelFit(model, device, models[key].download);
        const name = isolate(model.name, 'ltr');
        const refusal = fitReason(t, model, fit);
        const onPhone = models[key].download?.phase === 'ready';
        return {
            value: key,
            label: t(key === 'small' ? 'mobileApp.offline.picker.small' : 'mobileApp.offline.picker.large'),
            description:
                key === 'small'
                    ? t('mobileApp.offline.picker.smallDetail', { name, size: size(model.bytes) })
                    : t('mobileApp.offline.picker.largeDetail', { name, size: size(model.bytes), memory: isolate(model.memory.label, 'ltr') }),
            disabled: !fit.ok,
            // A refusal outranks the model being on the phone.
            note: refusal ? { text: refusal, tone: 'warning' as const } : onPhone ? { text: t('mobileApp.offline.model.downloaded'), tone: 'success' as const } : undefined,
            busy: loading && selected === key,
        };
    });
    return (
        <ChoiceList
            options={options}
            value={selected}
            onChange={(value) => (isModelKey(value) ? useOfflineStore.getState().select(value) : undefined)}
            accessibilityLabel={t('mobileApp.offline.picker.label')}
            testID="offline-picker"
        />
    );
}

/**
 * The selected model: its size and the phone's free space, then a Wi-Fi-only download with progress, Pause or Resume and
 * Cancel, then Load and Delete. Download is the primary action in every state. A download never starts, or resumes, unless
 * the phone keeps 2 GB free after it. It keeps going when this screen or the app is left, and a stall or failure offers
 * Retry. Every part that comes and goes fades.
 */
export function OfflineModelCard({ initialAsk, manage = false }: {
    /** Gallery scenes only: opens the Cancel confirmation on mount. */
    initialAsk?: 'cancel';
    /** Settings: download, pause, cancel and delete only; a chat is started from the model sheet. */
    manage?: boolean;
} = {}) {
    const t = useT();
    const key = useOfflineStore((s) => s.selected);
    const model = OFFLINE_MODELS[key];
    const { download, eta, imported, copied, stalled } = useOfflineStore((s) => s.models[key]);
    const device = useOfflineStore((s) => s.device);
    const engine = useOfflineStore((s) => s.phase);
    const notify = useOfflineStore((s) => s.notify);
    const store = useOfflineStore.getState;
    const { ask, sheet } = useConfirmSheet();
    useEffect(() => {
        store().followDownloads();
        store().readNotify();
    }, [store]);

    const free = device.freeBytes;
    const phase = download?.phase ?? 'none';
    const need = spaceNeeded(download, model.bytes);
    const tooFull = free !== null && free < need;
    const fit = modelFit(model, device, download);
    // Memory: the phone can't hold this model at all, so neither Download nor Load is offered.
    const memoryRefusal = !fit.ok && fit.kind !== 'storage' ? fitReason(t, model, fit) : null;
    const spaceLine = free === null ? null : tooFull ? t('mobileApp.offline.download.tooFull', { need: size(need), free: size(free) }) : t('mobileApp.offline.download.free', { free: size(free) });
    const modelName = t(key === 'small' ? 'mobileApp.offline.picker.small' : 'mobileApp.offline.picker.large');
    const line = download ? statusLine(download, eta, t, modelName, imported, stalled) : null;
    const leaveLine = phase === 'downloading' || phase === 'waitingWifi' || phase === 'checking' ? backgroundLine(notify, t) : null;
    const notice = () => downloadNotice(t, key);
    // The folder is listed once per finished download, not per progress event.
    const problem = useMemo(() => (phase === 'ready' ? folderProblem(t, key) : null), [phase, t, key]);
    // Every byte is here while checking, so the bar follows the files checked, short of full until the check ends.
    const checking = phase === 'checking' && !!download && download.fileCount > 0;
    const fraction = checking
        ? Math.min(download.checked, download.fileCount - 1) / download.fileCount
        : download && download.totalBytes > 0
          ? Math.min(1, download.receivedBytes / download.totalBytes)
          : 0;

    const confirmCancel = async () => {
        const ok = await ask({
            title: t('mobileApp.offline.download.cancelTitle'),
            body: [t('mobileApp.offline.download.cancelBody', { done: size(store().models[key].download?.receivedBytes ?? 0) })],
            confirmLabel: t('mobileApp.offline.download.delete'),
            cancelLabel: t('mobileApp.offline.download.keep'),
            danger: true,
        });
        if (ok) await store().deleteDownload(key);
    };
    const confirmDelete = async () => {
        const ok = await ask({
            title: t('mobileApp.offline.model.deleteTitle'),
            body: [t('mobileApp.offline.model.deleteBody', { size: size(store().models[key].download?.totalBytes || model.bytes) })],
            confirmLabel: t('mobileApp.offline.download.delete'),
            cancelLabel: t('mobileApp.offline.download.keep'),
            danger: true,
        });
        if (ok) await store().deleteDownload(key);
    };
    useEffect(() => {
        if (initialAsk === 'cancel') void confirmCancel();
        // eslint-disable-next-line react-hooks/exhaustive-deps
    }, []);

    const spaceText = spaceLine ? (
        <Text role="caption" tone={tooFull ? 'warning' : 'muted'} testID="offline-space">
            {spaceLine}
        </Text>
    ) : null;
    const withReason = (label: string) => (tooFull && spaceLine ? `${label}. ${spaceLine}` : memoryRefusal ? `${label}. ${memoryRefusal}` : undefined);
    const refused = tooFull || !!memoryRefusal || free === null;

    return (
        <Card padding="lg" testID="offline-model">
            <Stack gap="sm">
                <Text role="label" weight="semibold">{t('modelStatus.model')}</Text>
                {memoryRefusal ? <Text role="caption" tone="warning" testID="offline-fit">{memoryRefusal}</Text> : null}
                <Presence show={phase === 'none'} kind="height">
                    {phase === 'none' ? (
                        <Stack gap="sm">
                            <Text role="caption" tone="secondary">{t('mobileApp.offline.download.intro', { model: modelName, size: size(model.bytes) })}</Text>
                            {spaceText}
                            <Row>
                                <Button
                                    label={t('mobileApp.offline.download.start')}
                                    accessibilityLabel={withReason(t('mobileApp.offline.download.start'))}
                                    variant="primary"
                                    disabled={refused}
                                    onPress={() => void store().startDownload(key, notice())}
                                    testID="offline-download"
                                />
                            </Row>
                        </Stack>
                    ) : null}
                </Presence>
                <Presence show={!!(phase !== 'none' && phase !== 'ready')} kind="height">
                    {phase !== 'none' && phase !== 'ready' ? (
                        <ProgressLine
                            value={fraction}
                            accessibilityLabel={checking && line ? line.text : t('mobileApp.offline.download.progressLabel', { percent: Math.floor(fraction * 100) })}
                        />
                    ) : null}
                </Presence>
                <Presence show={!!line} kind="height">
                    {line ? (
                        <Swap keyed={line.tone}>
                            <Text role="caption" tone={line.tone} testID="offline-download-status">
                                {line.text}
                            </Text>
                        </Swap>
                    ) : null}
                </Presence>
                <Presence show={!!leaveLine} kind="height">
                    {leaveLine ? (
                        <Swap keyed={notify?.state ?? 'unasked'}>
                            <Text role="caption" tone="muted" testID="offline-download-background">
                                {leaveLine}
                            </Text>
                        </Swap>
                    ) : null}
                </Presence>
                <Presence show={!!((phase === 'paused' || phase === 'stopped') && tooFull)} kind="height">{(phase === 'paused' || phase === 'stopped') && tooFull ? spaceText : null}</Presence>
                <Presence show={!!(phase === 'downloading' || phase === 'waitingWifi' || phase === 'paused' || phase === 'checking' || phase === 'stopped')} kind="height">
                    {(phase === 'downloading' || phase === 'waitingWifi' || phase === 'paused' || phase === 'checking' || phase === 'stopped') ? (
                        <Row gap="sm" wrap>
                            {/* Waiting for Wi-Fi is already a pause, and it picks up by itself once Wi-Fi is back. */}
                            {phase === 'downloading' && stalled ? (
                                <Swap keyed="retry-stalled">
                                    <Button label={t('mobileApp.offline.download.retry')} variant="primary" onPress={() => void store().retryDownload(key, notice())} testID="offline-download-retry" />
                                </Swap>
                            ) : phase === 'downloading' ? (
                                <Swap keyed="pause">
                                    <Button label={t('mobileApp.offline.download.pause')} variant="secondary" onPress={() => void store().pauseDownload(key)} testID="offline-download-pause" />
                                </Swap>
                            ) : phase === 'paused' || phase === 'stopped' ? (
                                <Swap keyed={phase}>
                                    <Button
                                        label={t(phase === 'stopped' ? 'mobileApp.offline.download.retry' : 'mobileApp.offline.download.resume')}
                                        accessibilityLabel={withReason(t(phase === 'stopped' ? 'mobileApp.offline.download.retry' : 'mobileApp.offline.download.resume'))}
                                        variant="primary"
                                        disabled={refused}
                                        onPress={() => void (phase === 'stopped' ? store().retryDownload(key, notice()) : store().startDownload(key, notice()))}
                                        testID={phase === 'stopped' ? 'offline-download-retry' : 'offline-download-resume'}
                                    />
                                </Swap>
                            ) : null}
                            <Button label={t('mobileApp.offline.download.cancel')} variant="ghost" onPress={() => void confirmCancel()} testID="offline-download-cancel" />
                        </Row>
                    ) : null}
                </Presence>
                {/* The developer fallback: only when a copy is actually there, and below the download. */}
                <Presence show={!!(copied && (phase === 'none' || phase === 'paused' || phase === 'stopped'))} kind="height">
                    {copied && (phase === 'none' || phase === 'paused' || phase === 'stopped') ? (
                        <CopiedFolderFound folder={model.folder} modelKey={key} />
                    ) : null}
                </Presence>
                <Presence show={phase === 'ready'} kind="height">
                    {phase === 'ready' ? (
                        <Stack gap="sm">
                            {imported ? (
                                <Text role="caption" tone="secondary" testID="offline-copied-ready">
                                    {t('mobileApp.offline.copied.ready')}
                                </Text>
                            ) : null}
                            {problem ? <Text role="caption" tone="warning" testID="offline-folder-problem">{problem}</Text> : null}
                            <Row gap="sm" wrap>
                                {manage ? null : <Button
                                    label={t('mobileApp.offline.load')}
                                    accessibilityLabel={memoryRefusal ? `${t('mobileApp.offline.load')}. ${memoryRefusal}` : undefined}
                                    variant="primary"
                                    onPress={() => void store().load(undefined, key)}
                                    busy={engine === 'loading'}
                                    disabled={!!problem || !!memoryRefusal}
                                    testID="offline-load"
                                />}
                                <Button label={t('mobileApp.offline.model.delete')} variant="ghost" disabled={engine === 'loading'} onPress={() => void confirmDelete()} testID="offline-model-delete" />
                            </Row>
                        </Stack>
                    ) : null}
                </Presence>
            </Stack>
            {sheet}
        </Card>
    );
}

/** A model folder copied into the app's files, used in place of a download: a secondary button, shown only when one is found. */
function CopiedFolderFound({ folder, modelKey }: { folder: string; modelKey: OfflineModelKey }) {
    const t = useT();
    const store = useOfflineStore.getState;
    const [busy, setBusy] = useState(false);
    return (
        <Stack gap="sm" testID="offline-copied">
            <Text role="caption" tone="secondary">{t('mobileApp.offline.copied.found', { folder: isolate(folder, 'ltr') })}</Text>
            <Row>
                <Button
                    label={t('mobileApp.offline.copied.use')}
                    variant="secondary"
                    busy={busy}
                    onPress={() => {
                        setBusy(true);
                        void store().importCopiedFolder(modelKey).finally(() => setBusy(false));
                    }}
                    testID="offline-copied-use"
                />
            </Row>
        </Stack>
    );
}
