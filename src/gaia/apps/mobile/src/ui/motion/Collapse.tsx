// Copyright(C) 2026 Advanced Micro Devices, Inc. All rights reserved.
// SPDX-License-Identifier: MIT

import { useEffect, useState, type ReactNode } from 'react';
import { View } from 'react-native';
import Animated, { cancelAnimation, Easing, useAnimatedStyle, useSharedValue, withTiming } from 'react-native-reanimated';
import { a11yVisibility } from '../theme/a11y';
import { ENTER_SETTLE_MARGIN_MS, enterFrame } from './EnterView';
import { useMotion } from './useMotion';

export interface CollapseProps {
    show: boolean;
    /** The parent's gap in points, which opens and closes with the content. */
    gap?: number;
    /** Called once it has finished opening or closing, when what is around it has stopped moving. */
    onSettled?: () => void;
    children?: ReactNode;
}

/**
 * Like `Presence kind="height"`, but it stays in the layout while it leaves, so what is around it slides instead of
 * jumping, and nothing in it can be tapped or read out meanwhile. Shown from the start, it is simply there.
 */
export function Collapse({ show, gap = 0, onSettled, children }: CollapseProps) {
    const { enter, exit } = useMotion();
    const [mounted, setMounted] = useState(show);
    if (show && !mounted) setMounted(true);
    const progress = useSharedValue(show ? 1 : 0);
    const measured = useSharedValue(0);
    const { duration, easing, height, offset } = show ? enter('height') : exit('height');
    useEffect(() => {
        const to = show ? 1 : 0;
        progress.value = withTiming(to, { duration, easing: Easing.bezier(easing[0], easing[1], easing[2], easing[3]) });
        // The end state is forced, so an interrupted animation can't leave it half open.
        const settle = setTimeout(() => {
            cancelAnimation(progress);
            progress.value = to;
            if (!show) setMounted(false);
            onSettled?.();
        }, duration + ENTER_SETTLE_MARGIN_MS);
        return () => clearTimeout(settle);
    }, [show, progress, duration, easing, onSettled]);
    const style = useAnimatedStyle(() => ({
        ...enterFrame({ offset, height }, progress.value, measured.value),
        marginTop: height ? -gap * (1 - progress.value) : 0,
    }));
    if (!mounted) return null;
    return (
        <Animated.View
            pointerEvents={show ? 'auto' : 'none'}
            {...a11yVisibility({ accessibilityElementsHidden: !show, importantForAccessibility: show ? 'auto' : 'no-hide-descendants' })}
            style={[{ overflow: 'hidden' }, style]}
        >
            <View onLayout={(e) => measured.set(e.nativeEvent.layout.height)}>{children}</View>
        </Animated.View>
    );
}
