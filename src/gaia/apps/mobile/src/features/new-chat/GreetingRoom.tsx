// Copyright(C) 2026 Advanced Micro Devices, Inc. All rights reserved.
// SPDX-License-Identifier: MIT

import { useEffect, type ReactNode } from 'react';
import Animated, { ReduceMotion, useAnimatedStyle, useSharedValue, withTiming } from 'react-native-reanimated';

import { a11yVisibility } from '@/ui/theme/a11y';
import { useMotion } from '@/ui/motion';

/** What the eyes add above the greeting. */
export const EYES_HEIGHT = 56;

/** How much of the greeting fits whole in `body` points under `top` points of padding; an unmeasured one fits. */
export function greetingFit({ body, text, top }: { body: number; text: number; top: number }): 'all' | 'text' | 'none' {
    if (text === 0) return 'all';
    if (body >= top + EYES_HEIGHT + text) return 'all';
    return body >= top + text ? 'text' : 'none';
}

/** Fades the greeting out where only part of it would show. It keeps its place, so nothing moves and it can be measured. */
export function GreetingRoom({ gone, children }: { gone: boolean; children: ReactNode }) {
    const { duration } = useMotion();
    const opacity = useSharedValue(gone ? 0 : 1);
    useEffect(() => {
        opacity.value = withTiming(gone ? 0 : 1, { duration: duration.fast, reduceMotion: ReduceMotion.Never });
    }, [gone, opacity, duration.fast]);
    const style = useAnimatedStyle(() => ({ opacity: opacity.value }));
    return (
        <Animated.View style={style} testID="new-chat-greeting" {...a11yVisibility({ accessibilityElementsHidden: gone, importantForAccessibility: gone ? 'no-hide-descendants' : 'auto' })}>
            {children}
        </Animated.View>
    );
}
