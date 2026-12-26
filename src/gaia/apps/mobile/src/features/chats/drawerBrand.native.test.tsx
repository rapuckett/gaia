// Copyright(C) 2026 Advanced Micro Devices, Inc. All rights reserved.
// SPDX-License-Identifier: MIT

import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { fireEvent, render, screen } from '@testing-library/react-native';
import type { ReactNode } from 'react';
import { StyleSheet, Text } from 'react-native';
import { SafeAreaProvider } from 'react-native-safe-area-context';

import { setCoveredFrames } from '@/platform/windowControls';
import { HeaderTagProvider, ThemeProvider } from '@/ui';

import { ChatDrawerContent } from './ChatDrawerContent';

jest.mock('expo-router', () => ({ useIsFocused: () => true, useRouter: () => ({ replace: jest.fn(), push: jest.fn() }) }));

const wrap = ({ children }: { children: ReactNode }) => (
    <QueryClientProvider client={new QueryClient({ defaultOptions: { queries: { retry: false } } })}>
        <SafeAreaProvider initialMetrics={{ frame: { x: 0, y: 0, width: 377, height: 800 }, insets: { top: 0, left: 0, right: 0, bottom: 0 } }}>
            <ThemeProvider>
                <HeaderTagProvider tag={<Text>Demo</Text>}>{children}</HeaderTagProvider>
            </ThemeProvider>
        </SafeAreaProvider>
    </QueryClientProvider>
);

const layOut = async (testID: string, width: number) =>
    fireEvent(screen.getByTestId(testID, { includeHiddenElements: true }), 'layout', { nativeEvent: { layout: { x: 0, y: 0, width, height: 44 } } });

// Tag 55, mark 22, name 60 and two 8 pt gaps need 153.
it.each([
    [153, 'row'],
    [152, 'column-reverse'],
])('with %i pt for them, the tag and the name are laid out as a %s', async (room, direction) => {
    await render(<ChatDrawerContent onSelect={() => {}} routeNames={[]} />, { wrapper: wrap });
    await layOut('drawer-brand', room);
    await layOut('drawer-brand-tag', 55);
    await layOut('drawer-brand-probe', 60);
    expect(StyleSheet.flatten(screen.getByTestId('drawer-brand').props.style).flexDirection).toBe(direction);
    expect(screen.getByText('GAIA')).toBeTruthy();
});

it('is visible at once on an iPhone, whose status bar and cutout take no width from it', async () => {
    setCoveredFrames([
        { x: 0, y: 0, width: 390, height: 47 },
        { x: 132, y: 11, width: 126, height: 37 },
    ]);
    const onPhone = ({ children }: { children: ReactNode }) => (
        <QueryClientProvider client={new QueryClient({ defaultOptions: { queries: { retry: false } } })}>
            <SafeAreaProvider initialMetrics={{ frame: { x: 0, y: 0, width: 390, height: 844 }, insets: { top: 47, left: 0, right: 0, bottom: 0 } }}>
                <ThemeProvider>
                    <HeaderTagProvider tag={<Text>Demo</Text>}>{children}</HeaderTagProvider>
                </ThemeProvider>
            </SafeAreaProvider>
        </QueryClientProvider>
    );
    await render(<ChatDrawerContent onSelect={() => {}} routeNames={[]} />, { wrapper: onPhone });
    expect(StyleSheet.flatten(screen.getByTestId('drawer-brand').props.style).opacity).toBe(1);
    setCoveredFrames([]);
});
