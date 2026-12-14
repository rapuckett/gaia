// Copyright(C) 2026 Advanced Micro Devices, Inc. All rights reserved.
// SPDX-License-Identifier: MIT

import type { ReactNode } from 'react';
import Animated, { FadeIn, FadeOut, LinearTransition, useReducedMotion } from 'react-native-reanimated';

const FADE_MS = 220;
const REDUCED_FADE_MS = 120;

/** Fades its children in and out and eases where they move; under reduced motion a short cross-fade with no movement. */
export function Fade({ children, testID }: { children: ReactNode; testID?: string }) {
    const reduced = useReducedMotion();
    const ms = reduced ? REDUCED_FADE_MS : FADE_MS;
    return (
        <Animated.View entering={FadeIn.duration(ms)} exiting={FadeOut.duration(ms)} layout={reduced ? undefined : LinearTransition.duration(FADE_MS)} testID={testID}>
            {children}
        </Animated.View>
    );
}
