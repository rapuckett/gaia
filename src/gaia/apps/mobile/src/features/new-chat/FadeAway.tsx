// Copyright(C) 2026 Advanced Micro Devices, Inc. All rights reserved.
// SPDX-License-Identifier: MIT

import { useEffect, type ReactNode } from 'react';
import Animated, { ReduceMotion, useAnimatedStyle, useSharedValue, withTiming } from 'react-native-reanimated';

import { useMotion } from '@/ui';

/** Fades its content out in place, keeping its space, so what replaces it never shows over it. */
export function FadeAway({ away, children }: { away: boolean; children: ReactNode }) {
    const { duration } = useMotion();
    const opacity = useSharedValue(1);
    useEffect(() => {
        opacity.set(withTiming(away ? 0 : 1, { duration: duration.fast, reduceMotion: ReduceMotion.Never }));
    }, [away, duration.fast, opacity]);
    const style = useAnimatedStyle(() => ({ opacity: opacity.get() }));
    return (
        <Animated.View style={style} pointerEvents={away ? 'none' : 'auto'}>
            {children}
        </Animated.View>
    );
}
