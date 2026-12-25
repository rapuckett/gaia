// Copyright(C) 2026 Advanced Micro Devices, Inc. All rights reserved.
// SPDX-License-Identifier: MIT

import type { ReactNode } from 'react';
import { View } from 'react-native';

import { UnreachableSign } from '@/features/unreachable/UnreachableSign';
import { useUnreachableSignStore } from '@/state/unreachableSign';
import { HeaderRow, HeaderTag, Row, Spacer, Stack, Text, UpButton, useHeaderTag } from '@/ui';
import { useLargeText } from '@/ui/theme/a11y';

/** The settings header: back (when given), the title, and a badge beside the title, and actions at the end. At large text sizes the title goes under the buttons. */
export function SettingsHeader({ title, backLabel, onBack, titleEnd, end }: { title: string; backLabel?: string; onBack?: () => void; titleEnd?: ReactNode; end?: ReactNode }) {
    const largeText = useLargeText();
    const tag = useHeaderTag();
    const signShown = useUnreachableSignStore((s) => s.shown);
    const trailing = (
        <Row>
            <UnreachableSign />
            {end}
        </Row>
    );
    const back = onBack && backLabel ? <UpButton label={backLabel} onPress={onBack} /> : null;
    const titleText = <Text role="title" weight="semibold" numberOfLines={1} largeLines={2}>{title}</Text>;
    if (largeText) {
        return (
            <Stack paddingX="lg" paddingY="sm" gap="xs" accessibilityRole="header">
                {back || tag || end || signShown ? (
                    <HeaderRow role={false}>
                        {back}
                        <HeaderTag />
                        <Spacer />
                        {trailing}
                    </HeaderRow>
                ) : null}
                <Row gap="sm" wrap>
                    <View style={{ flexShrink: 1, minWidth: 0 }}>{titleText}</View>
                    {titleEnd}
                </Row>
            </Stack>
        );
    }
    return (
        <Stack paddingX="lg" paddingY="sm">
            <HeaderRow>
                {back}
                <HeaderTag />
                <Row gap="sm" flex={1}>
                    <View style={{ flexShrink: 1, minWidth: 0 }}>{titleText}</View>
                    {titleEnd}
                </Row>
                {trailing}
            </HeaderRow>
        </Stack>
    );
}
