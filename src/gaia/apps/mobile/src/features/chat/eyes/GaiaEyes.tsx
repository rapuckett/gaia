// Copyright(C) 2026 Advanced Micro Devices, Inc. All rights reserved.
// SPDX-License-Identifier: MIT

import { EYES_ANIMATIONS, EYES_CELL, EYES_VARIANTS, type EyesAnimation, type EyesState } from '@webui/components/gaiaEyesSheet';
import { useEffect, useMemo, useState } from 'react';
import { AppState, View } from 'react-native';
import Animated, { Easing, cancelAnimation, useAnimatedProps, useReducedMotion, useSharedValue, withRepeat, withTiming } from 'react-native-reanimated';
import Svg, { Path } from 'react-native-svg';

import { useDirection } from '@/i18n/useT';
import { useTheme } from '@/ui';
import { a11yVisibility } from '@/ui/theme/a11y';

import { EYES_FRAME_BITS } from './eyesFrames.gen';

const AnimatedPath = Animated.createAnimatedComponent(Path);

export const EYES_SIZE = EYES_CELL;
// Symmetric glyphs read the same either way; the rest turn with the text, as on the desktop.
const NEVER_MIRRORED: readonly EyesState[] = ['check', 'note'];

const BITS_PER_FRAME = EYES_CELL * 4;

// One frame as vector pixels: a rectangle per horizontal run of lit pixels.
export function framePath(cell: number): string {
    let d = '';
    for (let y = 0; y < EYES_CELL; y++) {
        const at = cell * BITS_PER_FRAME + y * 4;
        const row = parseInt(EYES_FRAME_BITS.slice(at, at + 4), 16);
        let x = 0;
        while (x < EYES_CELL) {
            if (!(row & (1 << (EYES_CELL - 1 - x)))) {
                x++;
                continue;
            }
            const from = x;
            while (x < EYES_CELL && row & (1 << (EYES_CELL - 1 - x))) x++;
            d += `M${from} ${y}h${x - from}v1h-${x - from}z`;
        }
    }
    return d || 'M0 0';
}

// One way to play `state`, chosen once per showing so the eyes vary between steps.
function pickVariant(state: EyesState): EyesAnimation {
    const all: readonly EyesAnimation[] = EYES_VARIANTS[state];
    return all[Math.floor(Math.random() * all.length)]!;
}

export function useAppActive(): boolean {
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
    /** Each sheet pixel is drawn this many points wide, crisp (vector rectangles on whole points, never a scaled bitmap). */
    scale?: number;
    /** `waiting` draws in the approval card's amber. */
    tone?: 'idle' | 'waiting';
}

/**
 * GAIA's pixel eyes, 16 pt: one clipped frame of the sprite sheet, stepped on the
 * UI thread. Decorative to screen readers. Reduce Motion, a backgrounded app and
 * `still` all hold the state's still frame.
 */
export function GaiaEyes({ state, still = false, scale = 1, tone = 'idle' }: GaiaEyesProps) {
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

    // Only this animation's frames are built, and only the UI thread holds them.
    const paths = useMemo(() => Array.from({ length: anim.frames }, (_, i) => framePath(anim.start + i)), [anim]);
    const drawn = useAnimatedProps(() => ({ d: paths[Math.min(Math.floor(frame.value), paths.length - 1)] }));

    const mirrored = rtl && !NEVER_MIRRORED.includes(state);
    return (
        <View
            style={{ width: EYES_CELL * scale, height: EYES_CELL * scale, overflow: 'hidden', transform: mirrored ? [{ scaleX: -1 }] : undefined }}
            {...a11yVisibility({ accessibilityElementsHidden: true, importantForAccessibility: 'no-hide-descendants' })}
            testID={`gaia-eyes-${state}`}
        >
            <Svg width={EYES_CELL * scale} height={EYES_CELL * scale} viewBox={`0 0 ${EYES_CELL} ${EYES_CELL}`}>
                <AnimatedPath animatedProps={drawn} fill={tone === 'waiting' ? colors.accentLight : colors.accent} />
            </Svg>
        </View>
    );
}
