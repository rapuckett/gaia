// Copyright(C) 2026 Advanced Micro Devices, Inc. All rights reserved.
// SPDX-License-Identifier: MIT

import { useEffect } from 'react';
import { View } from 'react-native';
import Animated, { useAnimatedStyle, useReducedMotion, useSharedValue, withTiming } from 'react-native-reanimated';
import { useDirection } from '@/i18n/useT';
import { physicalAlign } from '../text/direction';
import { LockBox, LockMark, LockReason, useLockable, type Locked } from '../controls/locked';
import { Pressable } from '../controls/Pressable';
import { Row } from '../layout/layout';
import { FirstLine } from '../text/FirstLine';
import { useLargeText } from '../theme/a11y';
import { useTheme } from '../theme/ThemeProvider';
import { Text } from '../text/Text';
import { motion } from '../tokens/generated';

export interface SwitchProps {
    value: boolean;
    onValueChange: (value: boolean) => void;
    label: string;
    description?: string;
    disabled?: boolean;
    /** Put the description under the title-and-switch row, full width. */
    descriptionBelow?: boolean;
    /** At large text the switch goes under a label that needs the whole width, so no word is split beside it. */
    wrapAtLargeText?: boolean;
    /** Read by screen readers after the label; for a switch that can't be changed here, why. */
    accessibilityHint?: string;
    /** With `disabled`: dims only the switch, so its title and description stay readable. */
    dimSwitchOnly?: boolean;
    /** A setting holds it fixed: a lock on the first line, announced disabled, and a tap shows `reason` for 5 s without calling `onValueChange`. */
    locked?: Locked;
    testID?: string;
}

const TRACK_W = 48;
const TRACK_H = 28;
const KNOB = 20;
const INSET = (TRACK_H - KNOB) / 2;
const TRAVEL = TRACK_W - KNOB - INSET * 2;

// The whole row is the touch target; the knob slides toward the end edge when on.
export function Switch({ value, onValueChange, label, description, disabled, descriptionBelow, accessibilityHint, dimSwitchOnly, locked, wrapAtLargeText, testID }: SwitchProps) {
    const lock = useLockable(locked);
    const { colors, radius, space } = useTheme();
    const rtl = useDirection() === 'rtl';
    const restSide = physicalAlign(rtl);
    const reduced = useReducedMotion();
    const largeText = useLargeText();
    const wraps = !!wrapAtLargeText && largeText;
    const progress = useSharedValue(value ? 1 : 0);

    useEffect(() => {
        const to = value ? 1 : 0;
        progress.value = reduced ? to : withTiming(to, { duration: motion.duration.Fast });
    }, [value, reduced, progress]);

    const knobStyle = useAnimatedStyle(() => {
        const x = progress.value * TRAVEL;
        return { transform: [{ translateX: rtl ? -x : x }] };
    });

    // One tree, locked or not: lifting the lock keeps the control mounted and lets the reason animate out.
    const row = (
        <Pressable
            onPress={() => (lock.held ? lock.press() : onValueChange(!value))}
            disabled={disabled && !lock.away}
            locked={lock.held}
            dimmed={dimSwitchOnly || lock.away ? false : disabled || lock.held}
            accessibilityHint={lock.held ? locked?.reason : accessibilityHint}
            accessibilityRole="switch"
            accessibilityLabel={description ? `${label}. ${description}` : label}
            aria-checked={value}
            testID={testID}
        >
            <Row gap="md" align="start" wrap={wraps}>
                <View style={{ ...(wraps ? { flexGrow: 1, flexShrink: 1 } : { flex: 1 }), minWidth: 0, paddingVertical: space.sm }}>
                    <Text role="ui" weight="medium" tone={lock.away ? 'muted' : undefined}>
                        {label}
                    </Text>
                    {description && !descriptionBelow ? (
                        <Text role="caption" tone="muted">
                            {description}
                        </Text>
                    ) : null}
                </View>
                {lock.mark ? (
                    <FirstLine role="ui" inset={space.sm}>
                        <LockMark />
                    </FirstLine>
                ) : null}
                <LockBox locked={locked}>
                    <FirstLine role="ui" inset={space.sm} markHeight={TRACK_H}>
                        <View
                            style={{
                                width: TRACK_W,
                                height: TRACK_H,
                                borderRadius: radius.full,
                                backgroundColor: value ? colors.accentSolid : colors.borderControl,
                                opacity: dimSwitchOnly && disabled && !lock.away ? 0.45 : 1,
                            }}
                        >
                            <Animated.View
                                style={[
                                    { position: 'absolute', top: INSET, [restSide]: INSET, width: KNOB, height: KNOB, borderRadius: radius.full, backgroundColor: colors.switchKnob,
                                        shadowColor: '#000',
                                        shadowOpacity: 0.2,
                                        shadowRadius: 1,
                                        shadowOffset: { width: 0, height: 1 },
                                        elevation: 1,
                                    },
                                    knobStyle,
                                ]}
                            />
                        </View>
                    </FirstLine>
                </LockBox>
            </Row>
            {description && descriptionBelow ? (
                <Text role="caption" tone="muted">
                    {description}
                </Text>
            ) : null}
        </Pressable>
    );
    return (
        <View>
            {row}
            <LockReason reason={lock.shown?.reason ?? null} testID={testID ? `${testID}-reason` : undefined} />
        </View>
    );
}
