// Copyright(C) 2026 Advanced Micro Devices, Inc. All rights reserved.
// SPDX-License-Identifier: MIT

import { EYES_CELL, EYES_SHEET_HEIGHT, EYES_SHEET_WIDTH, type EyesState } from '@webui/components/gaiaEyesSheet';
import { useEffect, useMemo, useRef } from 'react';
import { I18nManager, Image, View } from 'react-native';
import Animated, { cancelAnimation, Easing, useAnimatedStyle, useSharedValue, withRepeat, withTiming } from 'react-native-reanimated';
import { useMotion } from '../motion/useMotion';
import { useTheme } from '../theme/ThemeProvider';
import { cellOffset, eyesPlan, type EyesPlan } from './eyesPlan';

// eslint-disable-next-line @typescript-eslint/no-require-imports
const SHEET = require('@webui/assets/gaia-eyes.png');

export interface GaiaEyesProps {
    state: EyesState;
    /** Each sheet pixel is drawn this many points wide; the box is 16 times it. */
    scale?: number;
    testID?: string;
}

/** GAIA's pixel eyes, one frame of the sprite sheet at a time. Decorative: screen readers skip them. */
export function GaiaEyes({ state, scale = 3, testID }: GaiaEyesProps) {
    const { colors } = useTheme();
    const { reduced, duration } = useMotion();
    const plan = useMemo(() => eyesPlan(state, reduced), [state, reduced]);
    const frame = useSharedValue(0);
    const opacity = useSharedValue(0);
    const shown = useRef(false);

    useEffect(() => {
        const play = (p: EyesPlan) => {
            'worklet';
            cancelAnimation(frame);
            if (p.still) {
                frame.value = p.pose;
                return;
            }
            frame.value = 0;
            const run = withTiming(p.frames, { duration: p.duration, easing: Easing.linear });
            frame.value = p.loop ? withRepeat(run, -1, false) : run;
        };
        if (!shown.current) {
            shown.current = true;
            play(plan);
            opacity.value = withTiming(1, { duration: duration.standard });
            return;
        }
        // A new expression cross-fades; it never cuts.
        opacity.value = withTiming(0, { duration: duration.fast }, (done) => {
            'worklet';
            if (!done) return;
            play(plan);
            opacity.value = withTiming(1, { duration: duration.fast });
        });
    }, [plan, frame, opacity, duration.fast, duration.standard]);

    const { start, frames, still, pose } = plan;
    const sheetStyle = useAnimatedStyle(() => {
        const cell = still ? pose : start + Math.min(Math.floor(frame.value), frames - 1);
        const { x, y } = cellOffset(cell);
        return { transform: [{ translateX: -x }, { translateY: -y }] };
    });
    const fade = useAnimatedStyle(() => ({ opacity: opacity.value }));
    const color = plan.tone === 'waiting' ? colors.accentLight : colors.accentCyan;
    const side = EYES_CELL * scale;

    return (
        <Animated.View
            testID={testID}
            style={[{ width: side, height: side }, fade]}
            accessible={false}
            accessibilityElementsHidden
            importantForAccessibility="no-hide-descendants"
            aria-hidden
            pointerEvents="none"
        >
            <View style={{ width: side, height: side, transform: I18nManager.isRTL ? [{ scaleX: -1 }] : undefined }}>
                <View style={{ width: EYES_CELL, height: EYES_CELL, overflow: 'hidden', transformOrigin: 'top left', transform: [{ scale }] }}>
                    <Animated.View style={[{ width: EYES_SHEET_WIDTH, height: EYES_SHEET_HEIGHT }, sheetStyle]}>
                        <Image source={SHEET} style={{ width: EYES_SHEET_WIDTH, height: EYES_SHEET_HEIGHT, tintColor: color }} />
                    </Animated.View>
                </View>
            </View>
        </Animated.View>
    );
}
