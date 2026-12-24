// Copyright(C) 2026 Advanced Micro Devices, Inc. All rights reserved.
// SPDX-License-Identifier: MIT

import { useEffect, useLayoutEffect, useState } from 'react';
import Animated, { cancelAnimation, ReduceMotion, useAnimatedStyle, useSharedValue, withTiming } from 'react-native-reanimated';

import { useMotion } from '@/ui';

import { StartupScreen } from './StartupScreen';

const COVER = { position: 'absolute', top: 0, bottom: 0, start: 0, end: 0 } as const;
/** Frames this close together, this many in a row, mean the work of drawing the app is over. */
const SMOOTH_MS = 50;
const SMOOTH_FRAMES = 3;
/** A phone that never runs smoothly doesn't keep the start screen up. */
const SMOOTH_LIMIT_MS = 250;
/** Added to a fade before what it ended is acted on. */
const FADE_MARGIN_MS = 30;

/** Calls `onSmooth` once frames run again: a fade started while the app is still being drawn would be over before anyone saw it. */
export function WhenSmooth({ onSmooth }: { onSmooth: () => void }) {
    useEffect(() => {
        const from = performance.now();
        let last: number | null = null;
        let smooth = 0;
        let frame = 0;
        const step = () => {
            const now = performance.now();
            if (last !== null) smooth = now - last <= SMOOTH_MS ? smooth + 1 : 0;
            last = now;
            if (smooth >= SMOOTH_FRAMES || now - from >= SMOOTH_LIMIT_MS) onSmooth();
            else frame = requestAnimationFrame(step);
        };
        frame = requestAnimationFrame(step);
        return () => cancelAnimationFrame(frame);
    }, [onSmooth]);
    return null;
}

/**
 * "Starting GAIA…" over the whole app. `instant` is the launch: solid from its first frame; later ones fade in.
 * `onLaid` runs once nothing beneath can show through, `onGone` once `leaving` has faded it out.
 */
export function StartupCover({ upgrading, instant, leaving, onLaid, onGone }: { upgrading: boolean; instant: boolean; leaving: boolean; onLaid: () => void; onGone: () => void }) {
    const { duration, reduced } = useMotion();
    const ms = reduced ? duration.fast : duration.standard;
    const [appears] = useState(!instant);
    const opacity = useSharedValue(appears ? 0 : 1);
    useLayoutEffect(() => {
        if (appears) opacity.set(withTiming(1, { duration: ms, reduceMotion: ReduceMotion.Never }));
        // The second frame after the commit can only run once the first was drawn.
        let frame = 0;
        const timer = setTimeout(() => {
            frame = requestAnimationFrame(() => {
                frame = requestAnimationFrame(onLaid);
            });
        }, appears ? ms + FADE_MARGIN_MS : 0);
        return () => {
            clearTimeout(timer);
            cancelAnimationFrame(frame);
        };
    }, [appears, ms, onLaid, opacity]);
    useEffect(() => {
        if (!leaving) return undefined;
        opacity.set(withTiming(0, { duration: ms, reduceMotion: ReduceMotion.Never }));
        const timer = setTimeout(onGone, ms + FADE_MARGIN_MS);
        return () => {
            clearTimeout(timer);
            // Needed again before it was gone.
            cancelAnimation(opacity);
            opacity.set(1);
        };
    }, [leaving, ms, onGone, opacity]);
    const style = useAnimatedStyle(() => ({ opacity: opacity.get() }));
    return (
        <Animated.View style={[COVER, style]} pointerEvents={leaving ? 'none' : 'auto'} testID="startup-cover">
            <StartupScreen upgrading={upgrading} />
        </Animated.View>
    );
}
