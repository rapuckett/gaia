// Copyright(C) 2026 Advanced Micro Devices, Inc. All rights reserved.
// SPDX-License-Identifier: MIT

import { useMemo, type ReactNode } from 'react';
import type { StyleProp, ViewStyle } from 'react-native';
import Animated from 'react-native-reanimated';
import { enteringFrom, exitingFrom, movingFrom } from './layoutAnimations';
import { useMotion } from './useMotion';

/** The `entering`, `exiting` and `layout` props for one list row, to spread onto an `Animated.View` (or a FlatList cell). */
export function useRowMotion() {
    const { enter, exit, move } = useMotion();
    return useMemo(
        () => ({ entering: enteringFrom(enter('fade')), exiting: exitingFrom(exit('fade')), layout: movingFrom(move) }),
        [enter, exit, move],
    );
}

/** The layout transition for `Animated.FlatList`'s `itemLayoutAnimation`; undefined under Reduce Motion. */
export function useListLayout() {
    const { move } = useMotion();
    return useMemo(() => movingFrom(move), [move]);
}

/** A row that fades in when added, fades out when removed and slides when the rows around it change. */
export function AnimatedRow({ style, children }: { style?: StyleProp<ViewStyle>; children?: ReactNode }) {
    const motion = useRowMotion();
    return (
        <Animated.View {...motion} style={style}>
            {children}
        </Animated.View>
    );
}

/** A plain list container whose `AnimatedRow` children animate their own enter and exit while the remaining rows slide. */
export function AnimatedRows({ style, children }: { style?: StyleProp<ViewStyle>; children?: ReactNode }) {
    const { layout } = useRowMotion();
    return (
        <Animated.View layout={layout} style={style}>
            {children}
        </Animated.View>
    );
}

/** A FlatList `CellRendererComponent` that gives each cell the row enter and exit animations. */
export function AnimatedCell({ style, children, ...rest }: { style?: StyleProp<ViewStyle>; children?: ReactNode } & Record<string, unknown>) {
    const motion = useRowMotion();
    return (
        <Animated.View {...rest} {...motion} style={style}>
            {children}
        </Animated.View>
    );
}
