// Copyright(C) 2026 Advanced Micro Devices, Inc. All rights reserved.
// SPDX-License-Identifier: MIT

import { useState, type ReactNode } from 'react';

import { isolate } from '@webui/i18n/registry';
import type { SystemStatus } from '@webui/types';
import { gpuNames } from '@webui/utils/modelLabels';
import { shortModelName } from '@webui/utils/modelList.core';

import { useLocalModels, useModelActions, useModelDisplayName, useQueryFailure, useSystemStatus } from '@/data';
import { useLowDiskDownload } from '@/features/model/useLowDiskDownload';
import { PcLoading, useReadError } from '@/features/states/WaitsForPc';
import { technicalDetail, useT } from '@/i18n/useT';
import { Button, Card, Disclosure, Divider, LabelValueRow, Ltr, Notice, ProgressLine, Row, Rules, Stack, Text } from '@/ui';
import { useAccessibilityText } from '@/ui/theme/a11y';

import { LogsCard } from '@/features/logs';

import { isPcRefusal, PcOnlyNotice } from '../PcOnlyNotice';
import { SettingsAnchor } from '../targets';
import { ActionError, LoadAnywaySheet, RawDetails } from './advanced/errors';
import { ServerControlsSlot } from './advanced/ServerControls';
import { SetUpLocalButton } from './advanced/SetUpLocalButton';
import { capabilitiesText, needsLocalSetup, needText, startHintText, statusFlags } from './advanced/statusText';
import { useNeedsPc } from '@/features/states/useNeedsPc';

/** Settings > Advanced: the PC's status and model actions, then the Logs card; the server controls go in the slot. */
export default function Advanced() {
    return (
        <SettingsAnchor name="pane">
            <Stack gap="lg" paddingX="lg" paddingY="md">
                <StatusCard />
                <SettingsAnchor name="logs">
                    <LogsCard />
                </SettingsAnchor>
                <ServerControlsSlot />
            </Stack>
        </SettingsAnchor>
    );
}

/** A label and its value: the value ends the label's line, or wraps to its own full-width line when it doesn't fit; the hint sits under it. */
/** `live` marks a state, which is green when good; a plain fact takes a color only when it needs a look. */
function StatusRow({ label, value, ok, hint, live = false }: { label: string; value: ReactNode; ok: boolean; hint?: string; live?: boolean }) {
    // The hint follows the value: under it at the end of the line, or leading-aligned once the row stacks.
    const stacked = useAccessibilityText();
    return (
        <Stack gap="xs" paddingY="sm">
            <LabelValueRow
                testID="advanced-status-row"
                valueTestID="advanced-status-value"
                label={<Text role="label">{label}</Text>}
                value={<Text role="label" weight="semibold" tabular tone={ok ? (live ? 'success' : 'primary') : 'warning'}>{value}</Text>}
            />
            {hint ? <Text role="caption" tone="muted" align={stacked ? 'start' : 'end'}>{hint}</Text> : null}
        </Stack>
    );
}

function StatusCard() {
    const t = useT();
    const query = useSystemStatus();
    const failure = useQueryFailure(query);
    const status = query.data;
    const readError = useReadError(failure.error ?? query.error);
    const modelName = status ? status.default_model_name : null;
    const { sendAsking, sheet } = useLowDiskDownload();
    const actions = useModelActions(modelName, status, sendAsking);
    const [detailsOpen, setDetailsOpen] = useState(false);

    return (
        <Card padding="lg" testID="advanced-status" accessibilityLabel={t('settings.advanced.status')}>
            <Stack gap="md">
                {!status && !readError ? (
                    <PcLoading label={t('settings.advanced.checking')} />
                ) : !status && isPcRefusal(query.error) ? (
                    <PcOnlyNotice testID="advanced-status-pc-only" />
                ) : !status ? (
                    <Stack gap="sm">
                        <Notice
                            tone="warning"
                            message={t('settings.advanced.unreachable')}
                            action={{ label: t('settings.key.checkAgain'), onPress: () => void query.refetch() }}
                            testID="advanced-unreachable"
                        />
                        <RawDetails text={technicalDetail(failure.error)} />
                    </Stack>
                ) : (
                    <StatusBody
                        status={status}
                        modelName={modelName}
                        actions={actions}
                        detailsOpen={detailsOpen}
                        onToggleDetails={() => setDetailsOpen((v) => !v)}
                    />
                )}
            </Stack>
            {sheet}
        </Card>
    );
}

function StatusBody({ status, modelName, actions, detailsOpen, onToggleDetails }: {
    status: SystemStatus;
    modelName: string | null;
    actions: ReturnType<typeof useModelActions>;
    detailsOpen: boolean;
    onToggleDetails: () => void;
}) {
    const pc = useNeedsPc();
    const t = useT();
    useLocalModels(true);
    const displayName = useModelDisplayName();
    const { cloud, placeUnknown, wrongModel, smallContext, notDownloaded } = statusFlags(status);
    const needsLoad = (wrongModel || smallContext) && modelName !== null;
    const setupNeeded = needsLocalSetup(status);
    const downloading = actions.pending === 'download';
    const progress = status.download_progress;
    const downloadActive = progress?.state === 'starting' || progress?.state === 'downloading';
    const name = modelName ?? '';

    const serverHint = status.lemonade_running
        ? undefined
        : setupNeeded
          ? t('settings.advanced.notInstalledHint')
          : status.lemonade_error
            ? t('settings.advanced.queryFailed', { reason: isolate(status.lemonade_error, 'ltr') })
            : (startHintText(t, status) ?? t('settings.advanced.notRunningHint'));
    const serverValue = status.lemonade_running
        ? status.lemonade_version
            ? t.bare('settings.advanced.runningAt', { version: isolate(status.lemonade_version, 'ltr') })
            : t.bare('settings.advanced.running')
        : setupNeeded
          ? t.bare('settings.advanced.notInstalled')
          : status.lemonade_error
            ? t.bare('settings.advanced.unavailable')
            : t.bare('settings.advanced.notRunning');

    const disk = status.disk_space_gb;
    const memory = status.memory_available_gb;

    return (
        <Stack gap="md">
            <Rules>
                <StatusRow label={t('settings.advanced.modelServer')} value={serverValue} ok={status.lemonade_running} live hint={serverHint} />
                {setupNeeded ? <SetUpLocalButton /> : null}
                <StatusRow
                    label={t('settings.section.model')}
                    value={cloud && modelName ? <Ltr>{shortModelName(modelName)}</Ltr> : status.model_loaded ? <Ltr>{displayName(status.model_loaded)}</Ltr> : t.bare('settings.advanced.noneLoaded')}
                    ok={cloud ? !!modelName : !!status.model_loaded && status.expected_model_loaded !== false}
                    hint={
                        cloud
                            ? undefined
                            : status.model_loaded && status.expected_model_loaded === false
                              ? t('settings.advanced.expected', { name: isolate(name, 'ltr') })
                              : placeUnknown
                                ? t('settings.advanced.placeUnknown')
                                : !status.model_loaded
                                  ? t(status.lemonade_running ? 'settings.advanced.loadsFirst' : 'settings.advanced.loadsWhenBack')
                                  : undefined
                    }
                />
                <StatusRow
                    label={t('settings.advanced.disk')}
                    value={<Ltr>{`${disk} GB`}</Ltr>}
                    ok={disk > 5}
                    hint={
                        !status.model_loaded && disk < 30
                            ? t('settings.advanced.diskLow', { need: needText(status), size: isolate(`${disk} GB`, 'ltr') })
                            : undefined
                    }
                />
            </Rules>

            {notDownloaded ? (
                <Stack gap="sm">
                    <Divider />
                    <Text role="label" weight="semibold" accessibilityRole="header">{t('settings.advanced.notDownloaded')}</Text>
                    <Text role="caption" tone="muted">{t('settings.advanced.notDownloadedHint', { name: isolate(name, 'ltr'), need: needText(status) })}</Text>
                    <Button locked={pc}
                        label={downloading ? t('settings.advanced.downloading') : t('settings.model.download')}
                        variant="primary"
                        full
                        busy={downloading}
                        disabled={downloading}
                        onPress={() => void actions.download(false)}
                        testID="advanced-download"
                    />
                </Stack>
            ) : null}
            {downloading && downloadActive && progress ? (
                <ProgressLine value={progress.percent / 100} label={`${Math.round(progress.percent)}%`} />
            ) : null}

            {needsLoad ? (
                <Stack gap="sm">
                    <Divider />
                    <Text role="label" weight="semibold" accessibilityRole="header">{wrongModel ? t('settings.advanced.wrongModel') : t('settings.advanced.smallContext')}</Text>
                    <Text role="caption" tone="muted">{t('settings.advanced.loadHint', { name: isolate(name, 'ltr') })}</Text>
                    <Button locked={pc}
                        label={actions.pending === 'load' ? t('settings.advanced.loading') : t('settings.advanced.load')}
                        variant="primary"
                        full
                        busy={actions.pending === 'load'}
                        disabled={actions.pending === 'load'}
                        onPress={() => void actions.load()}
                        testID="advanced-load"
                    />
                </Stack>
            ) : null}

            {actions.error ? <ActionError error={actions.error} /> : null}

            <Disclosure title={t('settings.advanced.details')} open={detailsOpen} onToggle={onToggleDetails}>
                <Rules>
                    {status.model_size_gb != null ? (
                        <StatusRow label={t('settings.advanced.modelSize')} value={<Ltr>{`${status.model_size_gb} GB`}</Ltr>} ok />
                    ) : null}
                    {status.model_device && !cloud ? (
                        <StatusRow label={t('settings.advanced.device')} value={<Ltr>{status.model_device.toUpperCase()}</Ltr>} ok={status.model_device !== 'cpu'} />
                    ) : null}
                    {status.model_context_size != null ? (
                        <StatusRow
                            label={t('settings.advanced.context')}
                            value={t.bare('settings.ctx.tokens', { size: isolate(`${(status.model_context_size / 1024).toFixed(0)}K`, 'ltr') })}
                            ok={status.context_size_sufficient}
                        />
                    ) : null}
                    {status.model_labels && status.model_labels.length > 0 ? (
                        <StatusRow label={t('settings.advanced.capabilities')} value={capabilitiesText(t, status.model_labels)} ok />
                    ) : null}
                    <StatusRow
                        label={t('settings.advanced.embedding')}
                        value={status.embedding_model_loaded ? t.bare('settings.advanced.available') : t.bare('settings.advanced.notLoaded')}
                        ok={status.embedding_model_loaded}
                    />
                    {gpuNames(status).map((name) => (
                        <StatusRow
                            key={name}
                            label={t('resources.gpu')}
                            value={<Ltr>{`${name}${name === status.gpu_name && status.gpu_vram_gb ? ` (${status.gpu_vram_gb.toFixed(1)} GB)` : ''}`}</Ltr>}
                            ok
                        />
                    ))}
                    <StatusRow
                        label={t('settings.advanced.memory')}
                        value={memory != null ? <Ltr>{`${memory} GB`}</Ltr> : t.bare('settings.advanced.unknown')}
                        ok={memory != null && memory > 2}
                    />
                    {status.processor_name ? <StatusRow label={t('settings.advanced.processor')} value={<Ltr>{status.processor_name}</Ltr>} ok /> : null}
                    {status.lemonade_running && modelName !== null && !cloud ? (
                        <Row gap="md">
                            <Stack flex={1}>
                                <Text role="caption" tone="muted">{t('settings.advanced.corrupted')}</Text>
                            </Stack>
                            <Button locked={pc}
                                label={downloading ? t('settings.advanced.downloading') : t('settings.advanced.redownload')}
                                accessibilityLabel={downloading ? t('settings.advanced.downloading') : t('settings.advanced.redownload')}
                                variant="secondary"
                                size="sm"
                                shrink={false}
                                busy={downloading}
                                disabled={downloading}
                                onPress={() => void actions.download(true)}
                                testID="advanced-redownload"
                            />
                        </Row>
                    ) : null}
                </Rules>
            </Disclosure>

            <LoadAnywaySheet
                open={actions.loadBlocked !== null}
                name={name}
                onClose={actions.dismissLoadBlocked}
                onConfirm={() => {
                    actions.dismissLoadBlocked();
                    void actions.load(true);
                }}
            />
        </Stack>
    );
}

