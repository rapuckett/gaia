// Copyright(C) 2026 Advanced Micro Devices, Inc. All rights reserved.
// SPDX-License-Identifier: MIT

import type { ReactNode } from 'react';
import { View, type ViewStyle } from 'react-native';

/** Where a part of the preview sits inside its parent. */
export interface Span {
    y: number;
    height: number;
}

/** Tells where it was laid out, on mount and at each change. Jest never lays anything out, so its setup answers for this one. */
export function Measured({ onMeasured, style, testID, children }: { onMeasured(at: Span): void; style?: ViewStyle; testID?: string; children: ReactNode }) {
    return (
        <View style={style} onLayout={(e) => onMeasured({ y: e.nativeEvent.layout.y, height: e.nativeEvent.layout.height })} testID={testID}>
            {children}
        </View>
    );
}
