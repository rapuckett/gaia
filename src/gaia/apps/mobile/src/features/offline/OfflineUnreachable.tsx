// Copyright(C) 2026 Advanced Micro Devices, Inc. All rights reserved.
// SPDX-License-Identifier: MIT

import { useRouter } from 'expo-router';
import { useEffect, type ReactNode } from 'react';

import { useT } from '@/i18n/useT';
import { Button, Row, Stack, Text } from '@/ui';

import { hydrateOfflineStore, offlineEngineAvailable, useOfflineStore } from './offlineStore';

function OfflineUnreachableLine() {
    const t = useT();
    const router = useRouter();
    const ready = useOfflineStore((s) => s.download?.phase === 'ready');
    useEffect(() => useOfflineStore.getState().watchDownload(), []);
    // Only a press opens it: the phone never moves to the offline engine by itself, and /offline starts a new chat.
    return (
        <Stack gap="sm" testID="offline-unreachable">
            <Text role="label" tone="secondary">
                {t(ready ? 'mobileApp.offline.unreachable.ready' : 'mobileApp.offline.unreachable.notReady')}
            </Text>
            <Row>
                <Button
                    variant="secondary"
                    label={t(ready ? 'mobileApp.offline.unreachable.open' : 'mobileApp.offline.unreachable.setUp')}
                    onPress={() => router.push('/offline')}
                    testID="offline-unreachable-open"
                />
            </Row>
        </Stack>
    );
}

/**
 * The line and button the "Can't reach your PC" notice gains, as its children, while the developer switch is on in a build
 * with the engine; null otherwise, so the notice stays exactly as it was.
 */
export function useOfflineUnreachableLine(): ReactNode {
    const enabled = useOfflineStore((s) => s.enabled);
    useEffect(() => {
        void hydrateOfflineStore();
    }, []);
    return offlineEngineAvailable() && enabled ? <OfflineUnreachableLine /> : null;
}
