// Copyright(C) 2026 Advanced Micro Devices, Inc. All rights reserved.
// SPDX-License-Identifier: MIT

import { useQueryClient } from '@tanstack/react-query';
import { useState } from 'react';

import { useGaiaClient, useSetupStatus, useSystemStatus } from '@/data';
import { queryKeys } from '@/data/queries';
import { useT } from '@/i18n/useT';
import { IconButton, Icon, Pressable, Row, Stack, Text } from '@/ui';
import { CircleAlert, Download, X } from '@/ui/icons';

import { FieldLine } from '../states/FieldLine';
import { useDownloadQueue } from '../settings/panes/model/downloadQueue';
import { chipView } from './steps/downloadState';

/** What the chip shows: a setup run, the queue, or a pull Settings started. */
export function useChipView() {
    const status = useSetupStatus();
    const system = useSystemStatus();
    const queued = useDownloadQueue((s) => s.queue.length);
    const started = useDownloadQueue((s) => s.started);
    return chipView(status.data, queued, started, system.data?.download_progress);
}

/**
 * "Downloading 2 of 3 · 38%" while models download, or "A download failed" after one did; nothing otherwise.
 * `onPress` opens Settings > Model, where the downloads can be cancelled or resumed.
 */
export function DownloadChip({ onPress }: { onPress: () => void }) {
    const t = useT();
    const client = useGaiaClient();
    const queryClient = useQueryClient();
    const view = useChipView();
    const [dismissFailed, setDismissFailed] = useState(false);
    if (!view) return null;
    const failed = view.kind === 'failed';
    const label = failed
        ? t('download.chipFailed')
        : t('download.chip', { done: String(view.done), count: String(view.count), pct: String(view.percent) });
    const dismissModel = view.kind === 'failed' ? view.dismissModel : null;
    const dismiss = () => {
        if (!dismissModel || !client) return;
        setDismissFailed(false);
        // The PC still has the failure when the call is refused, so the chip stays.
        client.dismissDownloadFailure(dismissModel)
            .then(() => queryClient.invalidateQueries({ queryKey: queryKeys.systemStatus }))
            .catch(() => setDismissFailed(true));
    };
    return (
        <Stack gap="xs">
        <Row gap="xs" align="center">
            <Pressable onPress={onPress} accessibilityLabel={t('download.chipAria')} testID="download-chip">
                <Row gap="xs" align="center">
                    <Icon icon={failed ? CircleAlert : Download} size="sm" tone={failed ? 'danger' : 'accent'} />
                    <Text role="label" weight="medium" tone={failed ? 'danger' : 'primary'}>{label}</Text>
                </Row>
            </Pressable>
            {dismissModel ? <IconButton icon={X} size="sm" label={t('download.dismissFailed')} onPress={dismiss} testID="download-chip-dismiss" /> : null}
        </Row>
        <FieldLine message={dismissFailed ? t('mobileApp.download.dismissFailed') : undefined} />
        </Stack>
    );
}
