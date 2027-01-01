// Copyright(C) 2026 Advanced Micro Devices, Inc. All rights reserved.
// SPDX-License-Identifier: MIT

import type { ReactNode } from 'react';
import { View } from 'react-native';

import { useTheme } from '@/ui';

/** `warning` has a way forward; `danger` is a failure. */
export type AgentAlertTone = 'warning' | 'danger';

/** Notice's tinted box for an agent problem, over the page color so the new chat's dots don't show through. */
export function AgentAlertBox({ tone, children, testID }: { tone: AgentAlertTone; children: ReactNode; testID: string }) {
    const { colors, radius, space } = useTheme();
    const bar = tone === 'warning' ? colors.accentYellow : colors.danger;
    return (
        <View testID={testID} style={{ backgroundColor: colors.bgPrimary, borderRadius: radius.md }}>
            <View
                testID={`${testID}-tint`}
                style={{ backgroundColor: tone === 'warning' ? colors.accentYellowDim : colors.dangerDim, borderRadius: radius.md, borderWidth: 1, borderColor: `${bar}40`, padding: space.md }}
            >
                {children}
            </View>
        </View>
    );
}
