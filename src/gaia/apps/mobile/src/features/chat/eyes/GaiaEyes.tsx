// Copyright(C) 2026 Advanced Micro Devices, Inc. All rights reserved.
// SPDX-License-Identifier: MIT

import { EYES_ANIMATIONS, EYES_CELL, EYES_COLUMNS, EYES_SHEET_HEIGHT, EYES_SHEET_WIDTH, EYES_VARIANTS, type EyesAnimation, type EyesState } from '@webui/components/gaiaEyesSheet';
import { useEffect, useMemo, useState } from 'react';
import { AppState, Image, View } from 'react-native';
import Animated, { Easing, cancelAnimation, useAnimatedStyle, useReducedMotion, useSharedValue, withRepeat, withTiming } from 'react-native-reanimated';

import { useDirection } from '@/i18n/useT';
import { useTheme } from '@/ui';
import { a11yVisibility } from '@/ui/theme/a11y';

// The sheet scaled 3x with nearest-neighbor (npm run gen:gaia-eyes); @3x makes it 768 x 1488 pt, one image pixel per screen pixel on a 3x phone.
const SHEET = require('../../../../assets/gaia-eyes.png') as number;

export const EYES_SIZE = EYES_CELL;
// Symmetric glyphs read the same either way; the rest turn with the text, as on the desktop.
const NEVER_MIRRORED: readonly EyesState[] = ['check', 'note'];

// One way to play `state`, chosen once per showing so the eyes vary between steps.
function pickVariant(state: EyesState): EyesAnimation {
    const all: readonly EyesAnimation[] = EYES_VARIANTS[state];
    return all[Math.floor(Math.random() * all.length)]!;
}

function useAppActive(): boolean {
    const [active, setActive] = useState(AppState.currentState !== 'background');
    useEffect(() => {
        const sub = AppState.addEventListener('change', (next) => setActive(next !== 'background'));
        return () => sub.remove();
    }, []);
    return active;
}

export interface GaiaEyesProps {
    state: EyesState;
    /** Rest on the state's still frame instead of playing it. */
    still?: boolean;
}

/**
 * GAIA's pixel eyes, 16 pt: one clipped frame of the sprite sheet, stepped on the
 * UI thread. Decorative to screen readers. Reduce Motion, a backgrounded app and
 * `still` all hold the state's still frame.
 */
export function GaiaEyes({ state, still = false }: GaiaEyesProps) {
    const { colors } = useTheme();
    const reduced = useReducedMotion();
    const appActive = useAppActive();
    const rtl = useDirection() === 'rtl';
    const name = useMemo(() => pickVariant(state), [state]);
    const anim = EYES_ANIMATIONS[name];
    const frame = useSharedValue<number>(anim.pose);
    const plays = !still && !reduced && appActive;

    useEffect(() => {
        if (!plays) {
            frame.value = anim.pose;
            return undefined;
        }
        const lengthMs = (anim.frames / anim.fps) * 1000;
        frame.value = 0;
        const run = withTiming(anim.frames, { duration: lengthMs, easing: Easing.linear });
        frame.value = anim.loop ? withRepeat(run, -1, false) : run;
        return () => cancelAnimation(frame);
    }, [plays, anim, frame]);

    const sheet = useAnimatedStyle(() => {
        const cell = anim.start + Math.min(Math.floor(frame.value), anim.frames - 1);
        return { transform: [{ translateX: -(cell % EYES_COLUMNS) * EYES_CELL }, { translateY: -Math.floor(cell / EYES_COLUMNS) * EYES_CELL }] };
    });

    const mirrored = rtl && !NEVER_MIRRORED.includes(state);
    return (
        <View
            style={{ width: EYES_CELL, height: EYES_CELL, overflow: 'hidden', transform: mirrored ? [{ scaleX: -1 }] : undefined }}
            {...a11yVisibility({ accessibilityElementsHidden: true, importantForAccessibility: 'no-hide-descendants' })}
            testID={`gaia-eyes-${state}`}
        >
            <Animated.View style={[{ width: EYES_SHEET_WIDTH, height: EYES_SHEET_HEIGHT }, sheet]}>
                <Image source={SHEET} style={{ width: EYES_SHEET_WIDTH, height: EYES_SHEET_HEIGHT, tintColor: colors.accent }} resizeMode="stretch" fadeDuration={0} />
            </Animated.View>
        </View>
    );
}
