// Copyright(C) 2026 Advanced Micro Devices, Inc. All rights reserved.
// SPDX-License-Identifier: MIT

import type { ComponentRef, Ref } from 'react';
import { View, type AccessibilityActionEvent, type AccessibilityActionInfo } from 'react-native';
import type { LucideIcon } from 'lucide-react-native';
import { Text } from '../text/Text';
import { Icon } from './Icon';
import { Pressable, RIPPLE } from './Pressable';
import { Spinner } from './Spinner';
import { Row } from '../layout/layout';
import { useLargeText } from '../theme/a11y';
import { useTheme } from '../theme/ThemeProvider';
import type { Tone } from '../theme/tone';

export interface ButtonProps {
    label: string;
    onPress?: () => void;
    variant?: 'primary' | 'secondary' | 'ghost' | 'danger';
    size?: 'md' | 'sm';
    icon?: LucideIcon;
    iconEnd?: LucideIcon;
    busy?: boolean;
    disabled?: boolean;
    /** Looks disabled but still takes a tap, for a caller that answers it itself (an approval still arming). */
    held?: boolean;
    /** Shows the pressed state without a touch. */
    pressed?: boolean;
    full?: boolean;
    /** False keeps the button at its own width; set it beside a text that should wrap first. */
    shrink?: boolean;
    /** Pad a multi-line label, for a tall answer button; any label too wide for its row wraps rather than run off the screen. */
    wrap?: boolean;
    /** What a screen reader says instead of the visible label. */
    accessibilityLabel?: string;
    /** What a screen reader says after the label. */
    accessibilityHint?: string;
    /** Screen-reader actions; on Android an `activate` here takes TalkBack's double tap instead of `onPress`. */
    accessibilityActions?: readonly AccessibilityActionInfo[];
    onAccessibilityAction?: (event: AccessibilityActionEvent) => void;
    /** iOS: VoiceOver's double tap and Full Keyboard Access's Space, instead of `onPress`. */
    onAccessibilityTap?: () => void;
    /** Where the label stops growing with the person's text size. */
    maxScale?: number;
    /** The pressable's native view, to move a screen reader's focus to it. */
    ref?: Ref<ComponentRef<typeof View>>;
    testID?: string;
}

/** A shrinking button keeps its icon and a short word. */
export const BUTTON_MIN_WIDTH = 88;

export function Button({
    label,
    onPress,
    variant = 'secondary',
    size = 'md',
    icon,
    iconEnd,
    busy,
    disabled,
    held,
    pressed,
    full,
    shrink = true,
    wrap,
    accessibilityLabel,
    accessibilityHint,
    accessibilityActions,
    onAccessibilityAction,
    onAccessibilityTap,
    maxScale,
    ref,
    testID,
}: ButtonProps) {
    const { colors, radius } = useTheme();
    const largeText = useLargeText();
    const look: Record<NonNullable<ButtonProps['variant']>, { bg: string; border: string; tone: Tone }> = {
        primary: { bg: colors.actionFill, border: colors.actionFill, tone: 'onAction' },
        secondary: { bg: colors.bgTertiary, border: size === 'sm' ? colors.border : colors.borderLight, tone: 'primary' },
        ghost: { bg: 'transparent', border: colors.border, tone: 'accent' },
        danger: { bg: colors.dangerDim, border: 'transparent', tone: 'danger' },
    };
    const pressedBg = { primary: colors.actionFillHover, secondary: colors.bgActive, ghost: colors.bgTertiary, danger: colors.dangerDim };
    const v = look[variant];
    return (
        <View
            style={[
                full ? { alignSelf: 'stretch' } : shrink ? { alignSelf: 'flex-start', flexShrink: 1, minWidth: BUTTON_MIN_WIDTH, maxWidth: '100%' } : { alignSelf: 'flex-start', flexShrink: 0 },
                // A regular button's shape fills its target, so the ripple is clipped here; a small one clips its own shape.
                RIPPLE && size !== 'sm' ? { borderRadius: radius.md, overflow: 'hidden' } : null,
            ]}
        >
            <Pressable
                onPress={busy ? undefined : onPress}
                disabled={disabled}
                dimmed={disabled || held}
                minSize={size === 'sm' ? 44 : undefined}
                shape={size === 'sm' ? { radius: radius.sm } : undefined}
                accessibilityLabel={accessibilityLabel ?? label}
                accessibilityHint={accessibilityHint}
                accessibilityActions={accessibilityActions}
                onAccessibilityAction={onAccessibilityAction}
                onAccessibilityTap={onAccessibilityTap}
                aria-busy={!!busy}
                ref={ref}
                testID={testID}
            >
                {({ highlight }) => (
                <View
                    style={{
                        minHeight: size === 'sm' ? 28 : 48,
                        paddingHorizontal: size === 'sm' ? 10 : 16,
                        borderRadius: size === 'sm' ? radius.sm : radius.md,
                        borderWidth: 1,
                        borderColor: (highlight || pressed) && variant === 'primary' ? colors.actionFillHover : v.border,
                        backgroundColor: highlight || pressed ? pressedBg[variant] : v.bg,
                        alignItems: 'center',
                        justifyContent: 'center',
                    }}
                >
                    <Row gap="sm" justify="center">
                        {busy ? (
                            <Spinner size="sm" tone={v.tone} />
                        ) : icon ? (
                            <Icon icon={icon} size="sm" tone={v.tone} />
                        ) : null}
                        <View style={{ flexShrink: 1, minWidth: 0, paddingVertical: wrap || largeText ? 10 : size === 'sm' ? 2 : 4 }}>
                            <Text role={size === 'sm' ? 'caption' : 'ui'} weight="medium" tone={v.tone} align="center" glossInline maxScale={maxScale}>
                                {label}
                            </Text>
                        </View>
                        {iconEnd && !busy ? <Icon icon={iconEnd} size="sm" tone={v.tone} /> : null}
                    </Row>
                </View>
                )}
            </Pressable>
        </View>
    );
}

// Read by Row: in a stacked row the button spans the full width.
Button.fillsStackedRow = true;
