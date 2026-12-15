// Copyright(C) 2026 Advanced Micro Devices, Inc. All rights reserved.
// SPDX-License-Identifier: MIT

import { useEffect } from 'react';

import { hydrateOfflineStore, offlineEngineAvailable, someModelFits, useOfflineStore } from '@/features/offline/offlineStore';
import { useT } from '@/i18n/useT';
import { Button, Icon, Row, Screen, Stack, Surface, Text } from '@/ui';
import { Monitor } from '@/ui/icons';

/** What offline chat can do for voice mode: `off` (no engine, or no model fits this phone), or on with its model `ready` or `notReady`. */
export type OfflineChoice = 'off' | 'ready' | 'notReady';

/** The offline chat's state for the no-target card; it watches the model download while shown. */
export function useOfflineChoice(): OfflineChoice {
    const fits = useOfflineStore(someModelFits);
    useEffect(() => {
        void hydrateOfflineStore();
    }, []);
    const on = offlineEngineAvailable() && fits;
    const ready = useOfflineStore((s) => s.models.small.download?.phase === 'ready' || s.models.large.download?.phase === 'ready');
    useEffect(() => {
        if (on) useOfflineStore.getState().followDownloads();
    }, [on]);
    if (!on) return 'off';
    return ready ? 'ready' : 'notReady';
}

export interface VoiceNoTargetProps {
    offline: OfflineChoice;
    onPair(): void;
    /** Voice mode over the offline chat; offered only once its model is ready. */
    onUseOffline(): void;
    /** The offline chat's screen, which opens on its Model card while the model isn't ready. */
    onOpenOffline(): void;
    onClose(): void;
}

/** Voice mode with nothing to talk to: a card in the voice screen, offering a PC or, where a model fits this phone, offline chat. */
export function VoiceNoTarget({ offline, onPair, onUseOffline, onOpenOffline, onClose }: VoiceNoTargetProps) {
    const t = useT();
    return (
        <Screen width="flow" banner={null} scroll>
            <Stack flex={1} padding="lg" justify="center" width="100%">
                <Surface tone="card" border radius="lg" padding="lg" testID="voice-no-target">
                    <Stack gap="md">
                        <Icon icon={Monitor} size="lg" tone="accent" />
                        <Text role="title" weight="semibold" accessibilityRole="header">
                            {t(offline === 'off' ? 'mobileApp.voice.noTarget.title' : 'mobileApp.voice.noTarget.titleOffline')}
                        </Text>
                        <Text role="body" tone="secondary">
                            {t('mobileApp.voice.noTarget.body')}
                        </Text>
                        <Button variant="primary" label={t('mobileApp.voice.noTarget.pair')} onPress={onPair} full testID="voice-no-target-pair" />
                        <Row gap="sm" wrap>
                            {offline === 'ready' ? (
                                <Button variant="secondary" label={t('mobileApp.voice.noTarget.offline')} onPress={onUseOffline} shrink={false} testID="voice-no-target-offline" />
                            ) : null}
                            {offline === 'notReady' ? (
                                <Button variant="secondary" label={t('mobileApp.voice.noTarget.openOffline')} onPress={onOpenOffline} shrink={false} testID="voice-no-target-open-offline" />
                            ) : null}
                            <Button variant="secondary" label={t('mobile.close')} onPress={onClose} shrink={false} testID="voice-no-target-close" />
                        </Row>
                    </Stack>
                </Surface>
            </Stack>
        </Screen>
    );
}
