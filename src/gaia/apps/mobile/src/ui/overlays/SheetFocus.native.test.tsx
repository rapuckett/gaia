// Copyright(C) 2026 Advanced Micro Devices, Inc. All rights reserved.
// SPDX-License-Identifier: MIT

import { act, fireEvent, render, screen } from '@testing-library/react-native';
import type { ReactElement } from 'react';
import * as RN from 'react-native';
import { AccessibilityInfo, Platform, Text as RNText } from 'react-native';
import { SafeAreaProvider } from 'react-native-safe-area-context';

import { ThemeProvider } from '../theme/ThemeProvider';
import { Sheet } from './Sheet';
import { SheetHost } from './SheetHost';
import { sheetStore } from './sheetStore';

jest.mock('react-native-reanimated', () => {
    const { View } = jest.requireActual('react-native');
    return {
        __esModule: true,
        default: { View },
        Easing: { bezier: () => undefined },
        useAnimatedStyle: () => ({}),
        useReducedMotion: () => true,
        useSharedValue: (value: number) => ({ value }),
        withTiming: (value: number) => value,
    };
});
jest.mock('react-native-gesture-handler', () => ({
    GestureDetector: ({ children }: { children: ReactElement }) => children,
    usePanGesture: () => ({}),
}));
jest.mock('react-native-keyboard-controller', () => ({
    KeyboardAvoidingView: ({ children }: { children: ReactElement }) => children,
    useKeyboardState: () => 0,
}));

const describeNative = Platform.OS === 'web' ? describe.skip : describe;

const wrap = ({ children }: { children: ReactElement }) => (
    <SafeAreaProvider initialMetrics={{ frame: { x: 0, y: 0, width: 390, height: 800 }, insets: { top: 0, left: 0, right: 0, bottom: 0 } }}>
        <ThemeProvider>
            <SheetHost>{children}</SheetHost>
        </ThemeProvider>
    </SafeAreaProvider>
);

const layout = { nativeEvent: { layout: { x: 0, y: 0, width: 300, height: 40 } } };

describeNative('sheet screen-reader focus', () => {
    let focus: jest.SpyInstance;
    beforeEach(() => {
        sheetStore.reset();
        focus = jest.spyOn(AccessibilityInfo, 'setAccessibilityFocus').mockImplementation(() => undefined);
        jest.spyOn(RN, 'findNodeHandle').mockReturnValue(77);
    });
    afterEach(() => jest.restoreAllMocks());

    it('focuses the title once it is laid out, and labels the overlay with it', async () => {
        await render(
            <Sheet open title="Pick a model" onClose={() => undefined}>
                <RNText>body</RNText>
            </Sheet>,
            { wrapper: wrap },
        );
        expect(screen.getByTestId('sheet-host-overlay').props.accessibilityLabel).toBe('Pick a model');
        expect(focus).not.toHaveBeenCalled();
        const title = screen.getByText('Pick a model').parent!.parent!;
        await act(async () => {
            fireEvent(title, 'layout', layout);
            fireEvent(title, 'layout', layout);
        });
        expect(focus).toHaveBeenCalledTimes(1);
        expect(focus).toHaveBeenCalledWith(77);
    });

    it('focuses the body of an untitled sheet and leaves the overlay unlabeled', async () => {
        await render(
            <Sheet open onClose={() => undefined}>
                <RNText testID="first">first action</RNText>
            </Sheet>,
            { wrapper: wrap },
        );
        expect(screen.getByTestId('sheet-host-overlay').props.accessibilityLabel).toBeUndefined();
        const body = screen.getByTestId('first').parent!;
        await act(async () => {
            fireEvent(body, 'layout', layout);
        });
        expect(focus).toHaveBeenCalledWith(77);
    });
});
