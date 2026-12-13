// Copyright(C) 2026 Advanced Micro Devices, Inc. All rights reserved.
// SPDX-License-Identifier: MIT

import { View } from 'react-native';

import { useT } from '@/i18n/useT';
import { Icon, Row, Text, useTheme } from '@/ui';
import { Smartphone } from '@/ui/icons';

/** Says the chat runs on this phone, not the PC. Neutral, since accent would read as tappable; a screen reader hears the whole lede. */
export function WhereChip() {
    const t = useT();
    const { colors, radius } = useTheme();
    return (
        <View
            accessible
            accessibilityLabel={`${t('mobileApp.offline.where')}. ${t('mobileApp.offline.lede')}`}
            testID="offline-where"
            style={{
                alignSelf: 'flex-start',
                maxWidth: '100%',
                minHeight: 28,
                paddingHorizontal: 10,
                justifyContent: 'center',
                borderRadius: radius.full,
                borderWidth: 1,
                borderColor: colors.borderLight,
                backgroundColor: colors.bgTertiary,
            }}
        >
            <Row gap="xs">
                <Icon icon={Smartphone} size="sm" tone="secondary" />
                <View style={{ flexShrink: 1 }}>
                    <Text role="caption" weight="medium" tone="secondary" numberOfLines={1} compact>
                        {t('mobileApp.offline.where')}
                    </Text>
                </View>
            </Row>
        </View>
    );
}
