// Copyright(C) 2026 Advanced Micro Devices, Inc. All rights reserved.
// SPDX-License-Identifier: MIT

import { render, screen } from '@testing-library/react-native';
import type { ReactNode } from 'react';
import { Platform, StyleSheet } from 'react-native';
import { SafeAreaProvider } from 'react-native-safe-area-context';

import { TextField, ThemeProvider, useTheme } from '@/ui';

const describeNative = Platform.OS === 'web' ? describe.skip : describe;

const wrap = ({ children }: { children: ReactNode }) => (
    <SafeAreaProvider initialMetrics={{ frame: { x: 0, y: 0, width: 390, height: 800 }, insets: { top: 0, left: 0, right: 0, bottom: 0 } }}>
        <ThemeProvider>{children}</ThemeProvider>
    </SafeAreaProvider>
);

let colors: ReturnType<typeof useTheme>['colors'];
const Probe = () => {
    colors = useTheme().colors;
    return null;
};

describeNative('TextField errorTone', () => {
    it.each([
        { errorTone: 'warning' as const, line: () => colors.accentYellow },
        { errorTone: undefined, line: () => colors.danger },
    ])('draws the line in $errorTone and keeps the danger border', async ({ errorTone, line }) => {
        await render(
            <>
                <Probe />
                <TextField value="" onChangeText={jest.fn()} label="Name" error="Type a name first." errorTone={errorTone} testID="f" />
            </>,
            { wrapper: wrap },
        );
        expect(StyleSheet.flatten(screen.getByText('Type a name first.').props.style).color).toBe(line());
        expect(StyleSheet.flatten(screen.getByTestId('f-box').props.style).borderColor).toBe(colors.danger);
    });
});
