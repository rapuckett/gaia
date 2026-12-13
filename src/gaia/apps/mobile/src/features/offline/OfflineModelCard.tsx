// Copyright(C) 2026 Advanced Micro Devices, Inc. All rights reserved.
// SPDX-License-Identifier: MIT

import { useEffect, useMemo, useState } from 'react';

import { isolate } from '@webui/i18n/registry';

import { useT, type Translate } from '@/i18n/useT';
import { Button, Card, ProgressLine, Row, Stack, Text } from '@/ui';

import type { OfflineModelStatus } from '../../../optional-modules/gaia-offline-engine';
import { useConfirmSheet } from '../setup/sheets/ConfirmSheet';
import { OFFLINE_FOLDER, OFFLINE_MODEL } from './engineConfig';
import { size, spaceNeeded, statusLine } from './downloadText';
import { useOfflineStore } from './offlineStore';

/** What the engine needs in the model folder before it can load. */
function missingFiles(status: OfflineModelStatus): string[] {
    return [
        ...(status.hasConfig ? [] : ['config.json']),
        ...(status.hasTokenizer ? [] : ['tokenizer.json']),
        ...(status.hasChatTemplate ? [] : ['chat_template.jinja']),
        ...(status.shards > 0 ? [] : ['*.safetensors']),
    ];
}

function folderProblem(t: Translate): string | null {
    try {
        const missing = missingFiles(useOfflineStore.getState().modelStatus());
        return missing.length > 0 ? t('mobileApp.offline.folder.incomplete', { files: isolate(missing.join(', '), 'ltr') }) : null;
    } catch (err) {
        return t('mobileApp.offline.failed', { reason: isolate(err instanceof Error ? err.message : String(err), 'ltr') });
    }
}

/**
 * The offline model: its size and the phone's free space, then a Wi-Fi-only download with progress, Pause or Resume and
 * Cancel, then Load and Delete. A download never starts, or resumes, unless the phone keeps 2 GB free after it.
 */
export function OfflineModelCard({ initialAsk }: { /** Gallery scenes only: opens the Cancel confirmation on mount. */ initialAsk?: 'cancel' } = {}) {
    const t = useT();
    const download = useOfflineStore((s) => s.download);
    const free = useOfflineStore((s) => s.free);
    const eta = useOfflineStore((s) => s.eta);
    const engine = useOfflineStore((s) => s.phase);
    const imported = useOfflineStore((s) => s.imported);
    const copied = useOfflineStore((s) => s.copied);
    const store = useOfflineStore.getState;
    const { ask, sheet } = useConfirmSheet();
    useEffect(() => store().watchDownload(), [store]);

    const phase = download?.phase ?? 'none';
    const need = spaceNeeded(download);
    const tooFull = free !== null && free < need;
    const spaceLine = free === null ? null : tooFull ? t('mobileApp.offline.download.tooFull', { need: size(need), free: size(free) }) : t('mobileApp.offline.download.free', { free: size(free) });
    const line = download ? statusLine(download, eta, t, imported) : null;
    // The folder is listed once per finished download, not per progress event.
    const problem = useMemo(() => (phase === 'ready' ? folderProblem(t) : null), [phase, t]);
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
            body: [t('mobileApp.offline.download.cancelBody', { done: size(store().download?.receivedBytes ?? 0) })],
            confirmLabel: t('mobileApp.offline.download.delete'),
            cancelLabel: t('mobileApp.offline.download.keep'),
            danger: true,
        });
        if (ok) await store().deleteDownload();
    };
    const confirmDelete = async () => {
        const ok = await ask({
            title: t('mobileApp.offline.model.deleteTitle'),
            body: [t('mobileApp.offline.model.deleteBody', { size: size(store().download?.totalBytes || OFFLINE_MODEL.bytes) })],
            confirmLabel: t('mobileApp.offline.download.delete'),
            cancelLabel: t('mobileApp.offline.download.keep'),
            danger: true,
        });
        if (ok) await store().deleteDownload();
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
    const withReason = (label: string) => (tooFull && spaceLine ? `${label}. ${spaceLine}` : undefined);

    return (
        <Card padding="lg" testID="offline-model">
            <Stack gap="sm">
                <Text role="label" weight="semibold">{t('modelStatus.model')}</Text>
                {/* A found copy comes first: it skips the download. */}
                {copied && (phase === 'none' || phase === 'paused' || phase === 'stopped') ? <CopiedFolderFound /> : null}
                {phase === 'none' ? (
                    <>
                        <Text role="caption" tone="secondary">{t('mobileApp.offline.download.intro', { size: size(OFFLINE_MODEL.bytes) })}</Text>
                        {spaceText}
                        <Row>
                            <Button
                                label={t('mobileApp.offline.download.start')}
                                accessibilityLabel={withReason(t('mobileApp.offline.download.start'))}
                                disabled={tooFull || free === null}
                                onPress={() => void store().startDownload()}
                                testID="offline-download"
                            />
                        </Row>
                    </>
                ) : null}
                {phase !== 'none' && phase !== 'ready' ? (
                    <ProgressLine
                        value={fraction}
                        accessibilityLabel={checking && line ? line.text : t('mobileApp.offline.download.progressLabel', { percent: Math.floor(fraction * 100) })}
                    />
                ) : null}
                {line ? (
                    <Text role="caption" tone={line.tone} testID="offline-download-status">
                        {line.text}
                    </Text>
                ) : null}
                {(phase === 'paused' || phase === 'stopped') && tooFull ? spaceText : null}
                {phase === 'downloading' || phase === 'waitingWifi' || phase === 'paused' || phase === 'checking' || phase === 'stopped' ? (
                    <Row gap="sm" wrap>
                        {/* Waiting for Wi-Fi is already a pause, and it picks up by itself once Wi-Fi is back. */}
                        {phase === 'downloading' ? (
                            <Button label={t('mobileApp.offline.download.pause')} variant="secondary" onPress={() => void store().pauseDownload()} testID="offline-download-pause" />
                        ) : phase === 'paused' || phase === 'stopped' ? (
                            <Button
                                label={t('mobileApp.offline.download.resume')}
                                accessibilityLabel={withReason(t('mobileApp.offline.download.resume'))}
                                variant="secondary"
                                disabled={tooFull || free === null}
                                onPress={() => void store().startDownload()}
                                testID="offline-download-resume"
                            />
                        ) : null}
                        <Button label={t('mobileApp.offline.download.cancel')} variant="ghost" onPress={() => void confirmCancel()} testID="offline-download-cancel" />
                    </Row>
                ) : null}
                {!copied && (phase === 'none' || phase === 'paused' || phase === 'stopped') ? <CopyFromMac /> : null}
                {phase === 'ready' ? (
                    <>
                        {imported ? (
                            <Text role="caption" tone="secondary" testID="offline-copied-ready">
                                {t('mobileApp.offline.copied.ready')}
                            </Text>
                        ) : null}
                        {problem ? <Text role="caption" tone="warning" testID="offline-folder-problem">{problem}</Text> : null}
                        <Row gap="sm" wrap>
                            <Button label={t('mobileApp.offline.load')} onPress={() => void store().load()} busy={engine === 'loading'} disabled={!!problem} testID="offline-load" />
                            <Button label={t('mobileApp.offline.model.delete')} variant="ghost" disabled={engine === 'loading'} onPress={() => void confirmDelete()} testID="offline-model-delete" />
                        </Row>
                    </>
                ) : null}
            </Stack>
            {sheet}
        </Card>
    );
}

/** USB import: the model folder a Mac's Finder copied into the app's files, used in place of a download. */
function CopiedFolderFound() {
    const t = useT();
    const store = useOfflineStore.getState;
    const [busy, setBusy] = useState(false);
    return (
        <Stack gap="sm" testID="offline-copied">
            <Text role="caption" tone="secondary">{t('mobileApp.offline.copied.found', { folder: isolate(OFFLINE_FOLDER, 'ltr') })}</Text>
            <Row>
                <Button
                    label={t('mobileApp.offline.copied.use')}
                    busy={busy}
                    onPress={() => {
                        setBusy(true);
                        void store().importCopiedFolder().finally(() => setBusy(false));
                    }}
                    testID="offline-copied-use"
                />
            </Row>
        </Stack>
    );
}

/** How to copy the model folder from a Mac, with a button to look again once Finder is done. */
function CopyFromMac() {
    const t = useT();
    const store = useOfflineStore.getState;
    const [looked, setLooked] = useState(false);
    const folder = isolate(OFFLINE_FOLDER, 'ltr');
    return (
        <Stack gap="sm" testID="offline-copied-how">
            <Text role="caption" tone="secondary">{t('mobileApp.offline.copied.how', { folder })}</Text>
            {looked ? <Text role="caption" tone="muted" testID="offline-copied-not-yet">{t('mobileApp.offline.copied.notYet', { folder })}</Text> : null}
            <Row>
                <Button
                    label={t('mobileApp.offline.copied.look')}
                    variant="secondary"
                    onPress={() => {
                        store().lookForCopied();
                        setLooked(true);
                    }}
                    testID="offline-copied-look"
                />
            </Row>
        </Stack>
    );
}
