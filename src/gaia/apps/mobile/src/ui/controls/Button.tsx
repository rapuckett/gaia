// Copyright(C) 2026 Advanced Micro Devices, Inc. All rights reserved.
// SPDX-License-Identifier: MIT

import { useEffect, type ComponentRef, type ReactNode, type Ref } from 'react';
import Animated, { ReduceMotion, useAnimatedStyle, useSharedValue, withTiming } from 'react-native-reanimated';
import { View, type AccessibilityActionEvent, type AccessibilityActionInfo, type GestureResponderEvent } from 'react-native';
import type { LucideIcon } from 'lucide-react-native';
import { Text } from '../text/Text';
import { Icon, useIconPx } from './Icon';
import { AWAY_OPACITY, LockMark, LockReason, useLockable, type Locked } from './locked';
import { Pressable, RIPPLE } from './Pressable';
import { Spinner } from './Spinner';
import { Row } from '../layout/layout';
import { FirstLine } from '../text/FirstLine';
import { useMotion } from '../motion/useMotion';
import { TITLE_MAX_FONT_SCALE, useLargeText } from '../theme/a11y';
import { useTheme } from '../theme/ThemeProvider';
import type { Tone } from '../theme/tone';

export interface ButtonProps {
    label: string;
    onPress?: () => void;
    onPressIn?: (e: GestureResponderEvent) => void;
    /** At least this tall, its label centered: room for a wording it may change to. */
    minHeight?: number;
    /** For a button that opens something in place: whether it is open. */
    expanded?: boolean;
    variant?: 'primary' | 'secondary' | 'ghost' | 'danger';
    size?: 'md' | 'sm';
    icon?: LucideIcon;
    iconEnd?: LucideIcon;
    busy?: boolean;
    disabled?: boolean;
    /** A setting holds it fixed: a lock before the label, announced disabled, and a tap shows `reason` for 5 s without calling `onPress`. */
    locked?: Locked;
    /** Looks disabled but still takes a tap, for a caller that answers it itself (an approval still arming). */
    held?: boolean;
    /** Looks live but shows no press, for the moment before its tap counts. */
    quiet?: boolean;
    full?: boolean;
    /** False keeps the button at its own width; set it beside a text that should wrap first. */
    shrink?: boolean;
    /** Pad a multi-line label, for a tall answer button; any label too wide for its row wraps rather than run off the screen. */
    wrap?: boolean;
    /** What a screen reader says instead of the visible label. */
    accessibilityLabel?: string;
    /** What a screen reader adds after the label, such as what a held button waits for. */
    accessibilityHint?: string;
    /** Screen-reader actions; on Android an `activate` here takes TalkBack's double tap instead of `onPress`. */
    accessibilityActions?: readonly AccessibilityActionInfo[];
    onAccessibilityAction?: (event: AccessibilityActionEvent) => void;
    /** iOS: VoiceOver's double tap and Full Keyboard Access's Space, instead of `onPress`. */
    onAccessibilityTap?: () => void;
    /** Where the label stops growing with the person's text size; 2x unless set. */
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
    onPressIn,
    expanded,
    minHeight,
    variant = 'secondary',
    size = 'md',
    icon,
    iconEnd,
    busy,
    disabled,
    locked,
    held,
    quiet,
    full,
    shrink = true,
    wrap,
    accessibilityLabel,
    accessibilityHint,
    accessibilityActions,
    onAccessibilityAction,
    onAccessibilityTap,
    maxScale = TITLE_MAX_FONT_SCALE,
    ref,
    testID,
}: ButtonProps) {
    const { colors, radius } = useTheme();
    const lock = useLockable(locked);
    const largeText = useLargeText();
    const motion = useMotion();
    // A held button dims like a disabled one but still takes taps; going live fades back instead of snapping.
    const faded = held || lock.away;
    // The PC's fade moves nothing, so Reduce Motion keeps it.
    const awayFade = locked?.away !== undefined;
    const heldOpacity = useSharedValue(faded ? AWAY_OPACITY : 1);
    useEffect(() => {
        heldOpacity.value = withTiming(faded ? AWAY_OPACITY : 1, {
            duration: motion.reduced && !awayFade ? 0 : motion.duration.fast,
            reduceMotion: awayFade ? ReduceMotion.Never : ReduceMotion.System,
        });
    }, [faded, awayFade, heldOpacity, motion]);
    const heldStyle = useAnimatedStyle(() => ({ opacity: heldOpacity.value }));
    const look: Record<NonNullable<ButtonProps['variant']>, { bg: string; border: string; tone: Tone }> = {
        primary: { bg: colors.actionFill, border: colors.actionFill, tone: 'onAction' },
        secondary: { bg: colors.bgTertiary, border: size === 'sm' ? colors.border : colors.borderLight, tone: 'primary' },
        ghost: { bg: 'transparent', border: colors.border, tone: 'accent' },
        danger: { bg: colors.dangerDim, border: 'transparent', tone: 'danger' },
    };
    const pressedBg = { primary: colors.actionFillHover, secondary: colors.bgActive, ghost: colors.bgTertiary, danger: colors.dangerDim };
    const v = look[variant];
    const labelRole = size === 'sm' ? 'caption' : 'ui';
    const labelInset = wrap || largeText ? 10 : size === 'sm' ? 2 : 4;
    // Marks sit on the label's first line, so a label that wraps never leaves one beside its middle.
    const onFirstLine = (mark: ReactNode) => (
        <FirstLine role={labelRole} inset={labelInset} maxScale={maxScale}>
            {mark}
        </FirstLine>
    );
    const iconBox = useIconPx('sm', true, maxScale);
    const glyph = (mark: LucideIcon) => <Icon icon={mark} size="sm" tone={v.tone} scaled maxScale={maxScale} />;
    const button = (
        <Animated.View
            style={[
                heldStyle,
                full ? { alignSelf: 'stretch' } : shrink ? { alignSelf: 'flex-start', flexShrink: 1, minWidth: BUTTON_MIN_WIDTH, maxWidth: '100%' } : { alignSelf: 'flex-start', flexShrink: 0 },
                // A regular button's shape fills its target, so the ripple is clipped here; a small one clips its own shape.
                RIPPLE && size !== 'sm' ? { borderRadius: radius.md, overflow: 'hidden' } : null,
            ]}
        >
            <Pressable
                onPress={lock.held ? () => lock.press() : busy ? undefined : onPress}
                onPressIn={onPressIn}
                disabled={disabled && !lock.away}
                locked={lock.held}
                dimmed={lock.away ? false : disabled || lock.held}
                quiet={quiet}
                accessibilityHint={lock.held ? locked?.reason : accessibilityHint}
                minSize={size === 'sm' ? 44 : undefined}
                shape={size === 'sm' ? { radius: radius.sm } : undefined}
                accessibilityLabel={accessibilityLabel ?? label}
                accessibilityActions={accessibilityActions}
                onAccessibilityAction={onAccessibilityAction}
                onAccessibilityTap={onAccessibilityTap}
                aria-busy={!!busy}
                aria-expanded={expanded}
                ref={ref}
                testID={testID}
            >
                {({ highlight }) => (
                <View
                    style={{
                        minHeight: Math.max(minHeight ?? 0, size === 'sm' ? 28 : 48),
                        paddingHorizontal: size === 'sm' ? 10 : 16,
                        borderRadius: size === 'sm' ? radius.sm : radius.md,
                        borderWidth: 1,
                        borderColor: highlight && variant === 'primary' ? colors.actionFillHover : v.border,
                        backgroundColor: highlight ? pressedBg[variant] : v.bg,
                        alignItems: 'center',
                        justifyContent: 'center',
                    }}
                >
                    <Row gap="sm" justify="center" align="start">
                        {lock.mark ? onFirstLine(<LockMark />) : null}
                        {busy ? onFirstLine(<Spinner size="sm" tone={v.tone} box={icon ? iconBox : undefined} />) : icon ? onFirstLine(glyph(icon)) : null}
                        <View style={{ flexShrink: 1, minWidth: 0, paddingVertical: labelInset }}>
                            <Text role={labelRole} weight="medium" tone={v.tone} align="center" glossInline maxScale={maxScale}>
                                {label}
                            </Text>
                        </View>
                        {iconEnd && !busy ? onFirstLine(glyph(iconEnd)) : null}
                    </Row>
                </View>
                )}
            </Pressable>
        </Animated.View>
    );
    if (!locked) return button;
    return (
        <View style={full ? { alignSelf: 'stretch' } : { alignSelf: 'flex-start', maxWidth: '100%', flexShrink: shrink ? 1 : 0 }}>
            {button}
            <LockReason reason={lock.shown?.reason ?? null} testID={testID ? `${testID}-reason` : undefined} />
        </View>
    );
}

// Read by Row: in a stacked row the button spans the full width.
Button.fillsStackedRow = true;
