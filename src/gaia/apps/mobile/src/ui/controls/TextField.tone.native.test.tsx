// Copyright(C) 2026 Advanced Micro Devices, Inc. All rights reserved.
// SPDX-License-Identifier: MIT

import { render, renderHook, screen } from '@testing-library/react-native';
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

type Colors = ReturnType<typeof useTheme>['colors'];

describeNative('TextField errorTone', () => {
    it.each([
        { errorTone: 'warning' as const, line: (c: Colors) => c.accentYellow },
        { errorTone: undefined, line: (c: Colors) => c.danger },
    ])('draws the line in $errorTone and keeps the danger border', async ({ errorTone, line }) => {
        const { result } = await renderHook(() => useTheme(), { wrapper: wrap });
        const colors = result.current.colors;
        await render(
            <>
                <TextField value="" onChangeText={jest.fn()} label="Name" error="Type a name first." errorTone={errorTone} testID="f" />
            </>,
            { wrapper: wrap },
        );
        expect(StyleSheet.flatten(screen.getByText('Type a name first.').props.style).color).toBe(line(colors));
        expect(StyleSheet.flatten(screen.getByTestId('f-box').props.style).borderColor).toBe(colors.danger);
    });
});
