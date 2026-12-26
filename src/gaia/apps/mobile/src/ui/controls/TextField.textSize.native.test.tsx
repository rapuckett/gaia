// Copyright(C) 2026 Advanced Micro Devices, Inc. All rights reserved.
// SPDX-License-Identifier: MIT

import { act, render, screen } from '@testing-library/react-native';
import { Dimensions, Platform, StyleSheet } from 'react-native';

import { ThemeProvider } from '../theme/ThemeProvider';
import { TextField } from './TextField';

const describeNative = Platform.OS === 'web' ? describe.skip : describe;
const heightNow = () => StyleSheet.flatten(screen.getByTestId('field').props.style).height as number;
const field = () => <TextField value="" onChangeText={() => {}} accessibilityLabel="Search" testID="field" />;

const usualWindow = Dimensions.get('window');
// A change while the field is on screen, as the system setting sends it.
const textSize = (fontScale: number) => act(async () => Dimensions.set({ window: { ...usualWindow, fontScale } }));

afterEach(async () => textSize(usualWindow.fontScale));

describeNative('a one-line field while the text size changes', () => {
    it('grows and shrinks with it', async () => {
        await textSize(1);
        await render(field(), { wrapper: ThemeProvider });
        const usual = heightNow();
        await textSize(3);
        expect(heightNow()).toBeGreaterThan(usual * 1.5);
        await textSize(1);
        expect(heightNow()).toBe(usual);
    });
});
