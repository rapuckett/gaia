// Copyright(C) 2026 Advanced Micro Devices, Inc. All rights reserved.
// SPDX-License-Identifier: MIT

import { createContext, useContext, useEffect, useRef, type ComponentRef, type ReactNode } from 'react';
import { Platform, View, type ViewStyle } from 'react-native';

/** Where a part of the preview sits inside its parent. */
export interface Span {
    y: number;
    height: number;
}

/** Measures every part below it again. */
export type Remeasure = Set<() => void>;
/** Unset on a phone, which tells of every move. */
export const RemeasureContext = createContext<Remeasure | null>(null);

/** Tells where it was laid out, on mount and at each change; a browser tells only of a new size. Jest's setup answers for this one. */
export function Measured({ onMeasured, style, testID, children }: { onMeasured(at: Span): void; style?: ViewStyle; testID?: string; children: ReactNode }) {
    const again = useContext(RemeasureContext);
    const view = useRef<ComponentRef<typeof View>>(null);
    const latest = useRef(onMeasured);
    useEffect(() => {
        latest.current = onMeasured;
    });
    useEffect(() => {
        if (Platform.OS !== 'web' || !again) return undefined;
        const measure = () => view.current?.measure((_x, y, _width, height) => latest.current({ y, height }));
        again.add(measure);
        return () => {
            again.delete(measure);
        };
    }, [again]);
    return (
        <View ref={view} style={style} onLayout={(e) => onMeasured({ y: e.nativeEvent.layout.y, height: e.nativeEvent.layout.height })} testID={testID}>
            {children}
        </View>
    );
}
