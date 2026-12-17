// Copyright(C) 2026 Advanced Micro Devices, Inc. All rights reserved.
// SPDX-License-Identifier: MIT

import { useRouter } from 'expo-router';
import { useEffect } from 'react';

import { useT } from '@/i18n/useT';
import { Button, Row, Stack, Text } from '@/ui';

import { hydrateOfflineStore, offlineEngineAvailable, someModelFits, useOfflineStore } from './offlineStore';

export interface Retry {
    label: string;
    onPress: () => void;
}

/**
 * True while the "Can't reach your PC" notices offer offline chat: a build with the engine, on a phone that can hold a model.
 * Then a notice passes its retry to OfflineUnreachableLine instead of its `action`, so retrying stays the first button.
 */
export function useOfflineUnreachable(): boolean {
    const fits = useOfflineStore(someModelFits);
    useEffect(() => {
        void hydrateOfflineStore();
    }, []);
    return offlineEngineAvailable() && fits;
}

/** The notice's extra line, then its buttons: retry first, then offline chat, both secondary. */
export function OfflineUnreachableLine({ retry }: { retry?: Retry }) {
    const t = useT();
    const router = useRouter();
    // Any model on the phone will do: the screen it opens says which.
    const ready = useOfflineStore((s) => s.models.small.download?.phase === 'ready' || s.models.large.download?.phase === 'ready');
    useEffect(() => {
        useOfflineStore.getState().followDownloads();
    }, []);
    // Only a press opens it: the phone never moves to the offline engine by itself, and /offline starts a new chat.
    return (
        <Stack gap="sm" testID="offline-unreachable">
            <Text role="label" tone="secondary">
                {t(ready ? 'mobileApp.offline.unreachable.ready' : 'mobileApp.offline.unreachable.notReady')}
            </Text>
            <Row gap="sm" wrap>
                {retry ? <Button variant="secondary" label={retry.label} onPress={retry.onPress} shrink={false} /> : null}
                <Button
                    variant="secondary"
                    label={t(ready ? 'mobileApp.offline.unreachable.open' : 'mobileApp.offline.unreachable.setUp')}
                    onPress={() => router.push('/offline')}
                    shrink={false}
                    testID="offline-unreachable-open"
                />
            </Row>
        </Stack>
    );
}
