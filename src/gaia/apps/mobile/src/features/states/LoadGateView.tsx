// Copyright(C) 2026 Advanced Micro Devices, Inc. All rights reserved.
// SPDX-License-Identifier: MIT

import { useEffect, type ReactNode } from 'react';
import Animated, { FadeOut, useAnimatedStyle, useReducedMotion, useSharedValue, withTiming } from 'react-native-reanimated';

import type { LoadGate } from '@/data/loadGate';
import { NeedsPc } from '@/features/pairing/NeedsPc';
import { describeHttpFailure, useT } from '@/i18n/useT';
import { ErrorState } from '@/ui';

const FADE_MS = 200;
const FADE_REDUCED_MS = 100;

/** Fades its children in on mount, so a state never appears all at once; Reduce Motion shortens it to a quick cross-fade. */
function FadeSwap({ children }: { children: ReactNode }) {
    const reduced = useReducedMotion();
    const opacity = useSharedValue(0);
    useEffect(() => {
        opacity.value = withTiming(1, { duration: reduced ? FADE_REDUCED_MS : FADE_MS });
    }, [opacity, reduced]);
    const style = useAnimatedStyle(() => ({ opacity: opacity.value }));
    return (
        <Animated.View style={style} exiting={FadeOut}>
            {children}
        </Animated.View>
    );
}

/**
 * One screen for each way a list's first read can end that isn't the list: no PC (the pair prompt), still
 * loading (the skeleton), and failed or unanswered (the reason and Try again). `children` is the loaded view.
 */
export function LoadGateView({ gate, skeleton, children }: { gate: LoadGate; skeleton: ReactNode; children: ReactNode }) {
    const t = useT();
    if (gate.phase === 'ready') return <FadeSwap key="ready">{children}</FadeSwap>;
    if (gate.phase === 'noPc') return <FadeSwap key="noPc"><NeedsPc /></FadeSwap>;
    if (gate.phase === 'failed') {
        const failure = describeHttpFailure(gate.error, t);
        return (
            <FadeSwap key="failed">
                <ErrorState title={failure.text} detail={failure.detail} onRetry={gate.retry} />
            </FadeSwap>
        );
    }
    return <FadeSwap key="loading">{skeleton}</FadeSwap>;
}
