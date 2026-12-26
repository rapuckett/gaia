// Copyright(C) 2026 Advanced Micro Devices, Inc. All rights reserved.
// SPDX-License-Identifier: MIT

import { View } from 'react-native';
import type { LucideIcon } from 'lucide-react-native';
import { Icon } from './Icon';
import { LockBox, LockReason, useLockable, type Locked } from './locked';
import { Pressable, PRESSABLE_MIN_SIZE } from './Pressable';
import { Spinner } from './Spinner';
import { useTheme } from '../theme/ThemeProvider';
import type { Tone } from '../theme/tone';

export interface IconButtonProps {
    icon: LucideIcon;
    label: string;
    onPress?: () => void;
    variant?: 'ghost' | 'filled' | 'outlined' | 'primary' | 'danger' | 'raised';
    size?: 'md' | 'sm';
    /** Replaces the variant's icon color, e.g. a warning's amber. */
    tone?: Tone;
    busy?: boolean;
    disabled?: boolean;
    /** Put a `LockGroup` around it: the reason has no room under an icon. */
    locked?: Locked;
    /** The icon grows with the person's text size, up to 1.5x. */
    scaled?: boolean;
    testID?: string;
}

export function IconButton({
    icon,
    label,
    onPress,
    variant = 'ghost',
    size = 'md',
    tone,
    busy,
    disabled,
    locked,
    scaled,
    testID,
}: IconButtonProps) {
    const lock = useLockable(locked);
    const { colors, radius, shadows } = useTheme();
    const look: Record<NonNullable<IconButtonProps['variant']>, { bg: string; tone: Tone }> = {
        ghost: { bg: 'transparent', tone: 'secondary' },
        filled: { bg: colors.bgTertiary, tone: 'primary' },
        outlined: { bg: colors.bgTertiary, tone: 'primary' },
        primary: { bg: colors.actionFill, tone: 'onAction' },
        danger: { bg: colors.dangerDim, tone: 'danger' },
        raised: { bg: colors.bgSecondary, tone: 'primary' },
    };
    const v = { ...look[variant], ...(tone ? { tone } : null) };
    const box = size === 'sm' ? 36 : variant === 'raised' ? 38 : 44;
    return (
        <View>
            <LockBox locked={locked} style={{ minWidth: PRESSABLE_MIN_SIZE, minHeight: PRESSABLE_MIN_SIZE, alignItems: 'center', justifyContent: 'center' }}>
                <Pressable
                    onPress={lock.held ? () => lock.press() : busy ? undefined : onPress}
                    disabled={disabled && !lock.away}
                    locked={lock.held}
                    dimmed={lock.away ? false : disabled || lock.held}
                    accessibilityHint={lock.held ? locked?.reason : undefined}
                    accessibilityLabel={label}
                    aria-busy={!!busy}
                    testID={testID}
                    round
                >
                    <View
                        style={{
                            width: box,
                            height: box,
                            alignSelf: 'center',
                            borderRadius: radius.md,
                            backgroundColor: v.bg,
                            ...(variant === 'raised' ? { borderWidth: 1, borderColor: colors.border, boxShadow: shadows.sm } : null),
                            ...(variant === 'outlined' ? { borderWidth: 1, borderColor: colors.border } : null),
                            alignItems: 'center',
                            justifyContent: 'center',
                        }}
                    >
                        {busy ? <Spinner size="sm" tone={v.tone} /> : <Icon icon={icon} tone={v.tone} scaled={scaled} />}
                    </View>
                </Pressable>
            </LockBox>
            <LockReason reason={lock.shown?.reason ?? null} testID={testID ? `${testID}-reason` : undefined} />
        </View>
    );
}
