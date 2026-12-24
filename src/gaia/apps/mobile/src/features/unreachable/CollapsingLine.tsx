// Copyright(C) 2026 Advanced Micro Devices, Inc. All rights reserved.
// SPDX-License-Identifier: MIT

import { useEffect, useState, type ReactNode } from 'react';
import { View } from 'react-native';
import Animated, { Easing, useAnimatedStyle, useSharedValue, withTiming } from 'react-native-reanimated';

import { useMotion } from '@/ui';
import { enterFrame, reduceMotionFor } from '@/ui/motion/EnterView';

const CLIP = { overflow: 'hidden' } as const;
const MARGIN_MS = 30;

/** A line that opens and closes its own height, so the rows below slide both ways; `Presence` gives up its space at once when it leaves. Under Reduce Motion it only fades. */
export function CollapsingLine({ show, children }: { show: boolean; children: ReactNode }) {
    const { enter } = useMotion();
    const { duration, easing, height } = enter('height');
    const [mounted, setMounted] = useState(show);
    if (show && !mounted) setMounted(true);
    const progress = useSharedValue(0);
    const measured = useSharedValue(0);
    useEffect(() => {
        progress.value = withTiming(show ? 1 : 0, { duration, easing: Easing.bezier(easing[0], easing[1], easing[2], easing[3]), reduceMotion: reduceMotionFor({ offset: 0, height }) });
        if (show) return undefined;
        const gone = setTimeout(() => setMounted(false), duration + MARGIN_MS);
        return () => clearTimeout(gone);
    }, [show, duration, easing, height, progress]);
    const style = useAnimatedStyle(() => enterFrame({ offset: 0, height }, progress.value, measured.value));
    if (!mounted) return null;
    return (
        <Animated.View style={[CLIP, style]} pointerEvents={show ? 'auto' : 'none'}>
            <View onLayout={(e) => measured.set(e.nativeEvent.layout.height)}>{children}</View>
        </Animated.View>
    );
}
