// Copyright(C) 2026 Advanced Micro Devices, Inc. All rights reserved.
// SPDX-License-Identifier: MIT

import { useMemo, type ReactNode } from 'react';
import type { StyleProp, ViewStyle } from 'react-native';
import Animated from 'react-native-reanimated';
import { enteringFrom, exitingFrom } from './layoutAnimations';
import { useMotion } from './useMotion';

export interface SwapProps {
    /** Whatever identifies the content (a status, a loaded flag); when it changes the old content fades out as the new fades in. */
    keyed: string | number | boolean;
    style?: StyleProp<ViewStyle>;
    children?: ReactNode;
}

/** Cross-fades between contents, e.g. a skeleton turning into the loaded content or one status line replacing another. */
export function Swap({ keyed, style, children }: SwapProps) {
    const { enter, exit } = useMotion();
    const entering = useMemo(() => enteringFrom(enter('fade')), [enter]);
    const exiting = useMemo(() => exitingFrom(exit('fade')), [exit]);
    return (
        <Animated.View key={String(keyed)} entering={entering} exiting={exiting} style={style}>
            {children}
        </Animated.View>
    );
}
