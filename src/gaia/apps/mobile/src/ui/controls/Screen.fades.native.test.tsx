// Copyright(C) 2026 Advanced Micro Devices, Inc. All rights reserved.
// SPDX-License-Identifier: MIT

import { fireEvent, render, screen } from '@testing-library/react-native';
import { Platform, Text } from 'react-native';
import { SafeAreaProvider } from 'react-native-safe-area-context';

import { ThemeProvider } from '../theme/ThemeProvider';
import { Screen } from './Screen';

const describeNative = Platform.OS === 'web' ? describe.skip : describe;
const hidden = { includeHiddenElements: true };
const at = (y: number) => ({ nativeEvent: { contentOffset: { x: 0, y }, contentSize: { width: 390, height: 900 }, layoutMeasurement: { width: 390, height: 500 } } });

describeNative('a scrolling screen with fades', () => {
    it('fades whichever edge has content past it, and neither when it all fits', async () => {
        await render(
            <SafeAreaProvider initialMetrics={{ frame: { x: 0, y: 0, width: 390, height: 800 }, insets: { top: 0, left: 0, right: 0, bottom: 0 } }}>
                <ThemeProvider>
                    <Screen scroll fades scrollTestID="body">
                        <Text>long</Text>
                    </Screen>
                </ThemeProvider>
            </SafeAreaProvider>,
        );
        const body = screen.getByTestId('body');
        const start = () => screen.queryByTestId('screen-fade-start', hidden);
        const end = () => screen.queryByTestId('screen-fade', hidden);
        await fireEvent(body, 'layout', { nativeEvent: { layout: { x: 0, y: 0, width: 390, height: 500 } } });
        await fireEvent(body, 'contentSizeChange', 390, 500);
        expect([start(), end()]).toEqual([null, null]);
        await fireEvent(body, 'contentSizeChange', 390, 900);
        expect(start()).toBeNull();
        expect(end()).toBeTruthy();
        await fireEvent.scroll(body, at(400));
        expect(start()).toBeTruthy();
        expect(end()).toBeNull();
    });
});
