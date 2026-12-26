// Copyright(C) 2026 Advanced Micro Devices, Inc. All rights reserved.
// SPDX-License-Identifier: MIT

import type { LucideIcon } from 'lucide-react-native';
import { View } from 'react-native';
import { Icon } from '../controls/Icon';
import { LockBox, LockReason, useLockable, type Locked } from '../controls/locked';
import { Pressable } from '../controls/Pressable';
import { Check } from '../icons';
import { Row } from '../layout/layout';
import { useLargeText } from '../theme/a11y';
import { useTheme } from '../theme/ThemeProvider';
import { Text } from '../text/Text';

export interface ChipProps {
    label: string;
    /** The full label a screen reader says when `label` is the bare one. */
    accessibilityLabel?: string;
    /** What pressing it does, when the label alone doesn't say. */
    hint?: string;
    selected?: boolean;
    /** `tab` for a chip in a tab list, `checkbox` for an on/off chip (`selected` is its checked state); the others stay buttons. */
    role?: 'tab' | 'checkbox';
    onPress?: () => void;
    locked?: Locked;
    icon?: LucideIcon;
    /** Shows only the icon (and the check when selected); the label stays the accessibility label. Needs `icon`. */
    iconOnly?: boolean;
    testID?: string;
}

// Selected shows a check beside the label as well as the accent fill.
export function Chip({ label, accessibilityLabel, hint, selected, role, onPress, icon, iconOnly, locked, testID }: ChipProps) {
    const { colors, radius } = useTheme();
    const lock = useLockable(locked);
    // A long label takes a second line at large text instead of running off the screen.
    const lines = useLargeText() ? 2 : 1;
    return (
        <View style={{ maxWidth: '100%' }}>
            <Pressable inline hugHeight shape={{ radius: radius.full, hug: true }} onPress={() => (lock.held ? lock.press() : onPress?.())} locked={lock.held} dimmed={false} accessibilityRole={role} accessibilityLabel={accessibilityLabel ?? label} accessibilityHint={lock.held ? locked?.reason : hint} aria-selected={role === 'checkbox' ? undefined : !!selected} aria-checked={role === 'checkbox' ? !!selected : undefined} testID={testID}>
                <View style={{ alignSelf: 'flex-start', maxWidth: '100%', minHeight: 32, paddingHorizontal: iconOnly ? 9 : 13, justifyContent: 'center' }}>
                    <LockBox
                        locked={locked}
                        pointerEvents="none"
                        style={{ position: 'absolute', top: 0, bottom: 0, left: 0, right: 0, borderRadius: radius.full, borderWidth: 1, borderColor: selected ? colors.accentSolid : colors.borderLight, backgroundColor: selected ? colors.accentDim : colors.bgCard }}
                    />
                    <Row gap="xs">
                        {iconOnly && icon ? <Icon icon={icon} size="sm" tone={selected ? 'accent' : 'secondary'} /> : null}
                        {selected ? <Icon icon={Check} size="sm" tone="accent" /> : icon && !iconOnly ? <Icon icon={icon} size="sm" tone="secondary" /> : null}
                        {iconOnly && icon ? null : (
                            <View style={{ flexShrink: 1 }}>
                                <Text role="label" weight="medium" tone={lock.away ? 'muted' : selected ? 'accent' : 'primary'} numberOfLines={lines} compact>
                                    {label}
                                </Text>
                            </View>
                        )}
                    </Row>
                </View>
            </Pressable>
            <LockReason reason={lock.shown?.reason ?? null} />
        </View>
    );
}
