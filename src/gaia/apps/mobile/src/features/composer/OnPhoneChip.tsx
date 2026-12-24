// Copyright(C) 2026 Advanced Micro Devices, Inc. All rights reserved.
// SPDX-License-Identifier: MIT

import { View } from 'react-native';

import { useT } from '@/i18n/useT';
import { Icon, Pressable, Text, useTheme } from '@/ui';
import { Smartphone, X } from '@/ui/icons';

import { useChipRoom } from './ChipFitContext';

const NARROW_ROOM = 180;

/**
 * "On this phone ✕" in the composer's row: the label opens the model sheet, and in New chat the ✕ goes back to the PC.
 * An existing chat has no ✕, since leaving its place starts a new chat. It shrinks its label to fit the row, never scrolls.
 */
export function OnPhoneChip({ onPress, onClear }: { onPress: () => void; onClear?: () => void }) {
    const t = useT();
    const { colors, radius } = useTheme();
    const room = useChipRoom();
    // On the narrowest phones the label keeps its words and the icon gives way.
    const iconShown = room === undefined || room >= NARROW_ROOM;
    return (
        <View
            testID="on-phone-chip-box"
            style={{
                flexDirection: 'row',
                alignItems: 'center',
                maxWidth: room,
                minHeight: 32,
                borderRadius: radius.full,
                borderWidth: 1,
                borderColor: colors.borderLight,
                backgroundColor: colors.bgTertiary,
            }}
        >
            <View style={{ flexShrink: 1, minWidth: 0 }}>
                <Pressable onPress={onPress} accessibilityLabel={t('mobileApp.composer.chip.onPhoneLabel')} minSize={44} inline hugHeight testID="on-phone-chip">
                    <View style={{ flexDirection: 'row', alignItems: 'center', gap: 6, paddingStart: 10, paddingEnd: onClear ? 2 : 10, minHeight: 32 }}>
                        {iconShown ? <Icon icon={Smartphone} size="sm" tone="secondary" /> : null}
                        <View style={{ flexShrink: 1, minWidth: 0 }}>
                            <Text role="caption" weight="medium" tone="secondary" numberOfLines={1} compact>
                                {t.bare('mobileApp.composer.chip.onPhone')}
                            </Text>
                        </View>
                    </View>
                </Pressable>
            </View>
            {onClear ? (
                <Pressable onPress={onClear} accessibilityLabel={t('mobileApp.composer.chip.onPhoneClear')} minSize={44} inline hugHeight testID="on-phone-chip-clear">
                    <View style={{ paddingStart: 4, paddingEnd: 10, minHeight: 32, justifyContent: 'center' }}>
                        <Icon icon={X} size="sm" tone="secondary" />
                    </View>
                </Pressable>
            ) : null}
        </View>
    );
}
