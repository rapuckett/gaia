// Copyright(C) 2026 Advanced Micro Devices, Inc. All rights reserved.
// SPDX-License-Identifier: MIT

import { useContext, useEffect, useRef, useState, type ReactNode } from 'react';
import { Platform, StyleSheet, View, type LayoutChangeEvent, type StyleProp, type ViewStyle } from 'react-native';
import Animated, { cancelAnimation, Easing, ReduceMotion, useAnimatedStyle, useSharedValue, withDelay, withTiming } from 'react-native-reanimated';
import { ENTER_FROM_OPACITY, ENTER_SETTLE_MARGIN_MS } from './EnterView';
import { StackGapContext } from './stackGap';
import { useMotion } from './useMotion';

/** How long to wait for a height before showing the content at whatever size it takes. */
export const MEASURE_TIMEOUT_MS = 300;
/** The part of the standard duration the fade out takes, and the fade in waits. */
const FADE_SPLIT = 0.4;
/** The height value that leaves the content to size itself. */
const AUTO = -1;
// Native Yoga measures a `scroll` box's child at its natural height, not clamped to the animating one; CSS already does.
const CLIP: ViewStyle = { overflow: Platform.OS === 'web' ? 'hidden' : 'scroll' };

interface HeightProps {
    show: boolean;
    style?: StyleProp<ViewStyle>;
    children?: ReactNode;
}

interface HeightPresenceProps extends HeightProps {
    /** Content there at the first render takes its place without growing, for list rows that mount already filled. */
    stillAtFirst?: boolean;
}

/** `Presence kind="height"`: the wrapper's real height is animated, so what is below slides. */
export function HeightPresence({ show, style, children, stillAtFirst = false }: HeightPresenceProps) {
    const [mounted, setMounted] = useState(show);
    // What was last shown stays on screen through the exit.
    const [kept, setKept] = useState(children);
    // A caller that only mounts `Presence` once it has something to say still slides in.
    const [grows, setGrows] = useState(!(stillAtFirst && show));
    if (show && !mounted) setMounted(true);
    if (show && kept !== children) setKept(children);
    if (!show && !grows) setGrows(true);
    if (!show && !mounted) return null;
    return (
        <HeightBox show={show} grows={grows} style={style} onGone={() => setMounted(false)}>
            {show ? children : kept}
        </HeightBox>
    );
}

function HeightBox({ show, grows, style, onGone, children }: HeightProps & { grows: boolean; onGone: () => void }) {
    const { reduced, duration } = useMotion();
    const gap = useContext(StackGapContext);
    const [measured, setMeasured] = useState(0);
    const [startsOpen] = useState(!grows);
    const height = useSharedValue(startsOpen ? AUTO : 0);
    // 0 to 1 alongside the height, for the gap.
    const open = useSharedValue(startsOpen ? 1 : 0);
    const opacity = useSharedValue(ENTER_FROM_OPACITY);
    /** The height last animated to while shown; null before the enter and after an exit starts. */
    const settledAt = useRef<number | null>(null);
    const gone = useRef(onGone);
    useEffect(() => {
        gone.current = onGone;
    });

    useEffect(() => {
        const timed = (to: number, ms: number, easing: readonly number[] | 'in') =>
            withTiming(to, {
                duration: ms,
                easing: easing === 'in' ? Easing.bezier(0.42, 0, 1, 1) : Easing.bezier(easing[0]!, easing[1]!, easing[2]!, easing[3]!),
                reduceMotion: ReduceMotion.Never,
            });
        const after = (ms: number, animation: number) => withDelay(ms, animation, ReduceMotion.Never);
        const out = [0.22, 1, 0.36, 1];
        const stop = () => {
            cancelAnimation(height);
            cancelAnimation(open);
            cancelAnimation(opacity);
        };

        if (!show) {
            settledAt.current = null;
            const total = reduced ? duration.fast : duration.standard;
            const fade = reduced ? total : total * FADE_SPLIT;
            opacity.set(timed(0, fade, out));
            if (!reduced && height.get() !== AUTO) {
                height.set(after(fade, timed(0, total - fade, 'in')));
                open.set(after(fade, timed(0, total - fade, 'in')));
            }
            const done = setTimeout(() => gone.current(), total + ENTER_SETTLE_MARGIN_MS);
            return () => clearTimeout(done);
        }

        const settle = (to: number, ms: number) =>
            setTimeout(() => {
                stop();
                height.set(to);
                open.set(1);
                opacity.set(1);
            }, ms);

        if (measured <= 0 && settledAt.current === null) {
            if (startsOpen) opacity.set(timed(1, reduced ? duration.fast : duration.standard, out));
            const giveUp = settle(AUTO, MEASURE_TIMEOUT_MS);
            return () => clearTimeout(giveUp);
        }

        const resize = settledAt.current !== null;
        const first = settledAt.current === null;
        settledAt.current = measured;
        const ms = reduced ? duration.fast : resize ? duration.fast : duration.standard;
        // Already there at its natural size (first render, or after giving up): pinning it moves nothing.
        const inPlace = first && height.get() === AUTO;
        if (reduced || inPlace) {
            height.set(measured);
            open.set(1);
            opacity.set(timed(1, ms, out));
        } else {
            height.set(timed(measured, ms, out));
            open.set(timed(1, ms, out));
            opacity.set(resize ? timed(1, ms, out) : after(ms * FADE_SPLIT, timed(1, ms * (1 - FADE_SPLIT), out)));
        }
        const done = settle(measured, ms + ENTER_SETTLE_MARGIN_MS);
        return () => clearTimeout(done);
    }, [show, measured, reduced, duration, startsOpen, height, open, opacity]);

    // The caller's own vertical margins count only as far as the box is open, so they don't jump either.
    const flat = StyleSheet.flatten(style);
    const top = Number(flat?.marginTop ?? flat?.marginVertical ?? flat?.margin ?? 0);
    const bottom = Number(flat?.marginBottom ?? flat?.marginVertical ?? flat?.margin ?? 0);
    const animated = useAnimatedStyle(() => {
        const at = height.get();
        const frame: { height: number | 'auto'; opacity: number; marginTop?: number; marginBottom?: number } = { height: at < 0 ? 'auto' : at, opacity: opacity.get() };
        if (top !== 0) frame.marginTop = top * open.get();
        if (gap > 0 || bottom !== 0) frame.marginBottom = bottom * open.get() + gap * (open.get() - 1);
        return frame;
    });
    const onLayout = (e: LayoutChangeEvent) => {
        if (show) setMeasured(e.nativeEvent.layout.height);
    };
    return (
        <Animated.View
            style={[CLIP, style, animated]}
            pointerEvents={show ? 'auto' : 'none'}
            aria-hidden={!show}
            accessibilityElementsHidden={!show}
            importantForAccessibility={show ? 'auto' : 'no-hide-descendants'}
        >
            <View onLayout={onLayout} collapsable={false}>
                <StackGapContext.Provider value={0}>{children}</StackGapContext.Provider>
            </View>
        </Animated.View>
    );
}
