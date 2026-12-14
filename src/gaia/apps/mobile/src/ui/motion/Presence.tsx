// Copyright(C) 2026 Advanced Micro Devices, Inc. All rights reserved.
// SPDX-License-Identifier: MIT

import { useMemo, type ReactNode } from 'react';
import type { StyleProp, ViewStyle } from 'react-native';
import Animated from 'react-native-reanimated';
import { enteringFrom, exitingFrom } from './layoutAnimations';
import type { PresenceKind } from './spec';
import { useMotion } from './useMotion';

export interface PresenceProps {
    show: boolean;
    /** `fade` by default; `slideUp` and `slideDown` also move 8 pt; `height` grows and collapses the line so what is below slides. */
    kind?: PresenceKind;
    style?: StyleProp<ViewStyle>;
    children?: ReactNode;
}

/** Shows its children with an enter animation and removes them with an exit one, never instantly; Reduce Motion makes both a short fade. */
export function Presence({ show, kind = 'fade', style, children }: PresenceProps) {
    const { reduced, enter, exit } = useMotion();
    const entering = useMemo(() => enteringFrom(enter(kind)), [enter, kind]);
    const exiting = useMemo(() => exitingFrom(exit(kind)), [exit, kind]);
    if (!show) return null;
    // A collapsing height needs the overflow clipped; reanimated keeps the unmounted view on screen until its exit finishes.
    const clip = kind === 'height' && !reduced ? { overflow: 'hidden' as const } : null;
    return (
        <Animated.View entering={entering} exiting={exiting} style={[clip, style]}>
            {children}
        </Animated.View>
    );
}
