// Copyright(C) 2026 Advanced Micro Devices, Inc. All rights reserved.
// SPDX-License-Identifier: MIT

import { useState } from 'react';

import { isolate } from '@webui/i18n/registry';

import { describeError, useT } from '@/i18n/useT';
import { Button, Card, Notice, Presence, Row, Stack, Text } from '@/ui';

import { shareDiagnostics } from './shareDiagnostics';

/** Settings > Developer: shares the app's diagnostic lines in one tap, in every build. */
export function DiagnosticsCard() {
    const t = useT();
    const [sharing, setSharing] = useState(false);
    const [problem, setProblem] = useState<string | null>(null);
    const share = () => {
        setProblem(null);
        setSharing(true);
        shareDiagnostics()
            .catch((err: unknown) => setProblem(t('mobileApp.dev.diagnostics.failed', { reason: isolate(describeError(err, t), 'ltr') })))
            .finally(() => setSharing(false));
    };
    return (
        <Card padding="lg" testID="developer-diagnostics">
            <Stack gap="sm">
                <Text role="title" accessibilityRole="header">{t('mobileApp.dev.diagnostics.title')}</Text>
                <Text role="caption" tone="secondary">{t('mobileApp.dev.diagnostics.about')}</Text>
                <Row>
                    <Button label={t('mobileApp.dev.diagnostics.share')} variant="secondary" busy={sharing} onPress={share} testID="developer-diagnostics-share" />
                </Row>
                {problem ? <Presence show kind="height"><Notice tone="danger" message={problem} testID="developer-diagnostics-failed" /></Presence> : null}
            </Stack>
        </Card>
    );
}
