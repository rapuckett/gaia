// Copyright(C) 2026 Advanced Micro Devices, Inc. All rights reserved.
// SPDX-License-Identifier: MIT

import type { ReactNode } from 'react';
import { View } from 'react-native';

import { a11yVisibility } from '@/ui/theme/a11y';

/** Draws its children unseen and reports their natural width, for a choice between layouts. */
export function WidthProbe({ children, onWidth, testID }: { children: ReactNode; onWidth: (width: number) => void; testID: string }) {
    return (
        // The empty box keeps the wide one inside from widening the page on the web.
        <View
            pointerEvents="none"
            {...a11yVisibility({ accessibilityElementsHidden: true, importantForAccessibility: 'no-hide-descendants' })}
            style={{ position: 'absolute', width: 0, height: 0, overflow: 'hidden', opacity: 0 }}
        >
            <View style={{ width: 1000, alignItems: 'flex-start' }}>
                <View testID={testID} onLayout={(e) => onWidth(e.nativeEvent.layout.width)}>
                    {children}
                </View>
            </View>
        </View>
    );
}
