// Copyright(C) 2026 Advanced Micro Devices, Inc. All rights reserved.
// SPDX-License-Identifier: MIT

import { useEffect, useRef, useState, type ReactNode } from 'react';
import { Platform, View, type ViewStyle } from 'react-native';
import Animated, { cancelAnimation, Easing, ReduceMotion, useAnimatedStyle, useSharedValue, withDelay, withTiming } from 'react-native-reanimated';
import { a11yVisibility } from '../theme/a11y';
import { ENTER_FROM_OPACITY, ENTER_SETTLE_MARGIN_MS } from './EnterView';
import { useMotion } from './useMotion';

/** How long to wait for a height before showing the content at whatever size it takes. */
const MEASURE_TIMEOUT_MS = 300;
/** The part of the time the fade out takes, and the fade in waits, so text is never seen squeezed. */
const FADE_SPLIT = 0.4;
/** The height value that leaves the content to size itself. */
const AUTO = -1;
const EASE_OUT = [0.22, 1, 0.36, 1] as const;
const EASE_IN = [0.42, 0, 1, 1] as const;
// Native Yoga measures a `scroll` box's child at its natural height, not clamped to the animating one; CSS already does.
const CLIP: ViewStyle = { overflow: Platform.OS === 'web' ? 'hidden' : 'scroll' };

export interface CollapseProps {
    show: boolean;
    /** The parent's gap in points, which opens and closes with the content. */
    gap?: number;
    /** Called once it has finished opening or closing, when what is around it has stopped moving. */
    onSettled?: () => void;
    children?: ReactNode;
}

/**
 * Like `Presence kind="height"`, but it stays in the layout while it leaves: it fades, then its height closes, so what
 * is around it slides instead of jumping. Nothing in it can be tapped or read out meanwhile. Shown from the start, it
 * is simply there.
 */
export function Collapse({ show, gap = 0, onSettled, children }: CollapseProps) {
    const { reduced, duration } = useMotion();
    const [mounted, setMounted] = useState(show);
    if (show && !mounted) setMounted(true);
    const [ready, setReady] = useState(false);
    const measured = useRef(0);
    const isOpen = useRef(show);
    const height = useSharedValue(show ? AUTO : 0);
    // 0 to 1 alongside the height, for the gap.
    const open = useSharedValue(show ? 1 : 0);
    const opacity = useSharedValue(show ? 1 : ENTER_FROM_OPACITY);
    const settled = useRef(onSettled);
    useEffect(() => {
        settled.current = onSettled;
    });

    useEffect(() => {
        if (!mounted || (show && isOpen.current)) return undefined;
        const timed = (to: number, ms: number, [a, b, c, d]: readonly [number, number, number, number]) =>
            withTiming(to, { duration: ms, easing: Easing.bezier(a, b, c, d), reduceMotion: ReduceMotion.Never });
        const after = (ms: number, animation: number) => withDelay(ms, animation, ReduceMotion.Never);
        // The end state is forced, so an interrupted animation can't leave it half open.
        const settle = (ms: number) =>
            setTimeout(() => {
                [height, open, opacity].forEach((value) => cancelAnimation(value));
                height.set(show ? AUTO : 0);
                open.set(show ? 1 : 0);
                opacity.set(show ? 1 : ENTER_FROM_OPACITY);
                isOpen.current = show;
                if (!show) setMounted(false);
                settled.current?.();
            }, ms);

        if (show && !ready) {
            const giveUp = settle(MEASURE_TIMEOUT_MS);
            return () => clearTimeout(giveUp);
        }
        isOpen.current = false;
        const total = reduced ? duration.fast : duration.standard;
        const fade = total * FADE_SPLIT;
        if (reduced) {
            if (show) {
                height.set(AUTO);
                open.set(1);
            }
            opacity.set(timed(show ? 1 : 0, total, EASE_OUT));
        } else if (show) {
            height.set(timed(measured.current, total, EASE_OUT));
            open.set(timed(1, total, EASE_OUT));
            opacity.set(after(fade, timed(1, total - fade, EASE_OUT)));
        } else {
            if (height.value === AUTO) height.set(measured.current);
            opacity.set(timed(0, fade, EASE_OUT));
            height.set(after(fade, timed(0, total - fade, EASE_IN)));
            open.set(after(fade, timed(0, total - fade, EASE_IN)));
        }
        const done = settle(total + ENTER_SETTLE_MARGIN_MS);
        return () => clearTimeout(done);
    }, [show, mounted, ready, reduced, duration, height, open, opacity]);

    const style = useAnimatedStyle(() => ({
        height: height.value < 0 ? ('auto' as const) : height.value,
        opacity: opacity.value,
        marginTop: gap * (open.value - 1),
    }));
    if (!mounted) return null;
    return (
        <Animated.View
            pointerEvents={show ? 'auto' : 'none'}
            {...a11yVisibility({ accessibilityElementsHidden: !show, importantForAccessibility: show ? 'auto' : 'no-hide-descendants' })}
            style={[CLIP, style]}
        >
            <View
                collapsable={false}
                onLayout={(e) => {
                    measured.current = e.nativeEvent.layout.height;
                    if (measured.current > 0) setReady(true);
                }}
            >
                {children}
            </View>
        </Animated.View>
    );
}
