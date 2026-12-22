// Copyright(C) 2026 Advanced Micro Devices, Inc. All rights reserved.
// SPDX-License-Identifier: MIT

import { useEffect } from 'react';

import { useT } from '@/i18n/useT';
import { Card, Icon, Row, Stack, Text } from '@/ui';
import { Smartphone } from '@/ui/icons';

import { EarlyBadge, ON_DEVICE_EARLY } from './early';
import { OfflineModelCard, OfflineModelPicker } from './OfflineModelCard';
import { hydrateOfflineStore } from './offlineStore';
import { SmallWithdrawnNotice } from './SmallWithdrawnNotice';

/** Settings › Run mode's third card, beside Local and Cloud: the models that run on this phone, with their downloads. */
export function PhoneRunModeCard() {
    const t = useT();
    useEffect(() => {
        void hydrateOfflineStore();
    }, []);
    return (
        <Card padding="lg" testID="run-mode-card-phone">
            <Stack gap="md">
                <Row gap="xs" align="center" wrap>
                    <Icon icon={Smartphone} size="sm" tone="primary" />
                    <Text role="title" weight="semibold" accessibilityRole="header">
                        {t('mobileApp.offline.where')}
                    </Text>
                    <EarlyBadge />
                </Row>
                <Stack gap="xs">
                    <Text role="body" tone="secondary">{t('mobileApp.models.phone.lede')}</Text>
                    {ON_DEVICE_EARLY ? <Text role="caption" tone="muted">{t('mobileApp.models.phone.earlyLede')}</Text> : null}
                </Stack>
                <OfflineModelPicker />
                <SmallWithdrawnNotice manage />
                <OfflineModelCard manage />
            </Stack>
        </Card>
    );
}
