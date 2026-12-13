// Copyright(C) 2026 Advanced Micro Devices, Inc. All rights reserved.
// SPDX-License-Identifier: MIT

import { useRouter } from 'expo-router';
import { useEffect } from 'react';

import { useT } from '@/i18n/useT';
import { Card, Row, SmallButton, Stack, Switch } from '@/ui';

import { hydrateOfflineStore, useOfflineStore } from './offlineStore';

/** Settings > Developer: the hidden switch for the on-phone engine. Rendered only in builds that link it. */
export function OfflineEngineCard() {
    const t = useT();
    const router = useRouter();
    const enabled = useOfflineStore((s) => s.enabled);
    const hydrated = useOfflineStore((s) => s.hydrated);
    const setEnabled = useOfflineStore((s) => s.setEnabled);
    useEffect(() => {
        void hydrateOfflineStore();
    }, []);
    return (
        <Card padding="lg" testID="developer-offline-engine">
            <Stack gap="md">
                <Switch
                    value={enabled}
                    label={t('mobileApp.offline.switch')}
                    description={t('mobileApp.offline.switchHint')}
                    descriptionBelow
                    disabled={!hydrated}
                    onValueChange={(on) => void setEnabled(on)}
                    testID="developer-offline-engine-switch"
                />
                {enabled ? (
                    <Row>
                        <SmallButton label={t('mobileApp.offline.open')} onPress={() => router.push('/offline')} testID="developer-offline-engine-open" />
                    </Row>
                ) : null}
            </Stack>
        </Card>
    );
}
