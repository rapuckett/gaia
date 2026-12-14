// Copyright(C) 2026 Advanced Micro Devices, Inc. All rights reserved.
// SPDX-License-Identifier: MIT

import { useEffect } from 'react';
import { View } from 'react-native';
import Animated, { useAnimatedStyle, useReducedMotion, useSharedValue, withTiming } from 'react-native-reanimated';

import { useDirection } from '@/i18n/useT';
import { FirstLine, Pressable, Row, Text, useTheme } from '@/ui';
import { motion } from '@/ui/tokens/generated';

const TRACK_W = 48;
const TRACK_H = 28;
const KNOB = 20;
const INSET = (TRACK_H - KNOB) / 2;
const TRAVEL = TRACK_W - KNOB - INSET * 2;

export interface OptionSwitchProps {
    value: boolean;
    onValueChange(value: boolean): void;
    label: string;
    description: string;
    disabled?: boolean;
    testID?: string;
}

/** The ui Switch with its track on the label's first line, as ListRow puts a trailing control; the ui Switch centers it on the whole block. */
export function OptionSwitch({ value, onValueChange, label, description, disabled, testID }: OptionSwitchProps) {
    const { colors, radius, space } = useTheme();
    const rtl = useDirection() === 'rtl';
    const reduced = useReducedMotion();
    const progress = useSharedValue(value ? 1 : 0);
    useEffect(() => {
        const to = value ? 1 : 0;
        progress.value = reduced ? to : withTiming(to, { duration: motion.duration.Fast });
    }, [value, reduced, progress]);
    const knobStyle = useAnimatedStyle(() => {
        const x = progress.value * TRAVEL;
        return { transform: [{ translateX: rtl ? -x : x }] };
    });
    return (
        <Pressable
            onPress={() => onValueChange(!value)}
            disabled={disabled}
            dimmed={false}
            accessibilityRole="switch"
            accessibilityLabel={`${label}. ${description}`}
            aria-checked={value}
            testID={testID}
        >
            <Row gap="md" align="start">
                <View style={{ flex: 1, minWidth: 0, paddingVertical: space.sm }}>
                    <Text role="ui" weight="medium" minLineHeight={TRACK_H}>
                        {label}
                    </Text>
                    <Text role="caption" tone="muted">
                        {description}
                    </Text>
                </View>
                <View style={{ flexShrink: 0, paddingVertical: space.sm }}>
                    <FirstLine role="ui">
                        <View style={{ width: TRACK_W, height: TRACK_H, borderRadius: radius.full, backgroundColor: value ? colors.accentSolid : colors.borderControl, opacity: disabled ? 0.45 : 1 }}>
                            <Animated.View
                                style={[
                                    { position: 'absolute', top: INSET, start: INSET, width: KNOB, height: KNOB, borderRadius: radius.full, backgroundColor: colors.switchKnob, shadowColor: '#000', shadowOpacity: 0.2, shadowRadius: 1, shadowOffset: { width: 0, height: 1 }, elevation: 1 },
                                    knobStyle,
                                ]}
                            />
                        </View>
                    </FirstLine>
                </View>
            </Row>
        </Pressable>
    );
}
