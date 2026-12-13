// Copyright(C) 2026 Advanced Micro Devices, Inc. All rights reserved.
// SPDX-License-Identifier: MIT

import { memo } from 'react';
import { View } from 'react-native';

import { isolate } from '@webui/i18n/registry';

import { useT } from '@/i18n/useT';
import { Divider, Row, Stack, Text } from '@/ui';

/** A scheduled run's start in the transcript: its caption centered between hairlines. */
export const ScheduleRunDivider = memo(function ScheduleRunDivider({ n, time }: { n: string; time: string }) {
    const t = useT();
    const label = t('msg.scheduledRun', { n: isolate(n, 'ltr'), time: isolate(time, 'ltr') });
    return (
        <Stack paddingX="lg" paddingY="md" testID="schedule-run-divider">
            <Row align="center" gap="md">
                <View style={{ flex: 1 }}>
                    <Divider />
                </View>
                <Text role="caption" tone="muted" align="center">
                    {label}
                </Text>
                <View style={{ flex: 1 }}>
                    <Divider />
                </View>
            </Row>
        </Stack>
    );
});
