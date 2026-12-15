// Copyright(C) 2026 Advanced Micro Devices, Inc. All rights reserved.
// SPDX-License-Identifier: MIT

import { useState } from 'react';

import { isolate } from '@webui/i18n/registry';

import { shareFile } from '@/features/share/shareFile';
import { describeError, useT } from '@/i18n/useT';
import { Button, Card, Row, Stack, Text } from '@/ui';

import { useOfflineStore } from './offlineStore';

/** Settings > Developer: the on-device engine's diagnostics. Rendered only in builds that link it; its models live in Run mode. */
export function OfflineEngineCard() {
    return (
        <Card padding="lg" testID="developer-offline-engine">
            <RunLogShare />
        </Card>
    );
}

/** Shares runs.jsonl, the device pass's measurements, through the phone's share sheet. */
function RunLogShare() {
    const t = useT();
    // A finished run may have just written the log's first line.
    useOfflineStore((s) => s.lastRun);
    const [problem, setProblem] = useState<string | null>(null);
    let url: string | null = null;
    let readError: string | null = null;
    try {
        url = useOfflineStore.getState().runLogUrl();
    } catch (err) {
        readError = describeError(err, t);
    }
    const label = t('mobileApp.offline.runLog.share');
    const reason = readError ? t('mobileApp.offline.runLog.failed', { reason: isolate(readError, 'ltr') }) : url ? null : t('mobileApp.offline.runLog.none');
    const share = (file: string) => {
        setProblem(null);
        shareFile(file).catch((err: unknown) => setProblem(t('mobileApp.offline.runLog.failed', { reason: isolate(describeError(err, t), 'ltr') })));
    };
    return (
        <Stack gap="xs">
            <Text role="caption" tone="secondary">{t('mobileApp.offline.runLog.about')}</Text>
            <Row>
                <Button
                    label={label}
                    variant="secondary"
                    accessibilityLabel={reason ? `${label}. ${reason}` : undefined}
                    disabled={!url}
                    onPress={() => (url ? share(url) : undefined)}
                    testID="developer-offline-run-log"
                />
            </Row>
            {reason ?? problem ? (
                <Text role="caption" tone={reason && !readError ? 'muted' : 'warning'} testID="developer-offline-run-log-note">
                    {reason ?? problem}
                </Text>
            ) : null}
        </Stack>
    );
}
