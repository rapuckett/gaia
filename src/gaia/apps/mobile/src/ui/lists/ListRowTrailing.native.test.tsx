// Copyright(C) 2026 Advanced Micro Devices, Inc. All rights reserved.
// SPDX-License-Identifier: MIT

import { act, fireEvent, render, screen } from '@testing-library/react-native';
import { Platform, StyleSheet, View } from 'react-native';

import { atFontScale } from '@/test-support/fontScale';
import { ThemeProvider } from '@/ui';
import { space } from '../tokens/space';

import { ListRow } from './ListRow';

const describeNative = Platform.OS === 'web' ? describe.skip : describe;

/** The height, line and margin the row gives a trailing control of `height`. */
async function lay(height: number, pressable: boolean) {
    await render(
        <ThemeProvider>
            <ListRow title="Budget" testID="row" onPress={pressable ? () => {} : undefined} trailing={<View testID="control" />} />
        </ThemeProvider>,
    );
    let measured = screen.getByTestId('control').parent!;
    while (!measured.props.onLayout && measured.parent) measured = measured.parent;
    await act(async () => {
        fireEvent(measured, 'layout', { nativeEvent: { layout: { x: 0, y: 0, width: 44, height } } });
    });
    const box = screen.getByTestId('first-line');
    let margin = 0;
    for (let node = screen.getByTestId('control').parent; node && node.props.testID !== 'first-line'; node = node.parent) {
        margin += Number(StyleSheet.flatten(node.props.style)?.marginVertical ?? 0);
    }
    let surface = screen.getByText('Budget').parent!;
    while (StyleSheet.flatten(surface.props.style)?.paddingHorizontal === undefined) surface = surface.parent!;
    return {
        line: Number(StyleSheet.flatten(box.props.style).minHeight),
        margin,
        rowHeight: Number(StyleSheet.flatten(surface.props.style).minHeight),
    };
}

describeNative.each([
    ['a pressable row', true],
    ['a row that is not pressable', false],
])('ListRow trailing control on %s', (_, pressable) => {
    afterEach(() => jest.restoreAllMocks());

    it.each([
        [36, 1],
        [44, 1],
        [48, 1],
        [84, 3.1],
    ])('centers a %d pt control on the first line at text scale %d', async (height, scale) => {
        atFontScale(scale);
        const { line, margin, rowHeight } = await lay(height, pressable);
        expect(height).toBeGreaterThan(line);
        expect(margin).toBeCloseTo(-(height - line) / 2);
        expect(rowHeight).toBe(Math.max(48, height + 2 * space.sm));
    });

    it.each([
        [36, 3.1],
        [44, 3.1],
        [16, 1],
    ])('leaves a %d pt mark shorter than the line alone at text scale %d', async (height, scale) => {
        atFontScale(scale);
        const { line, margin, rowHeight } = await lay(height, pressable);
        expect(height).toBeLessThan(line);
        expect(margin).toBeCloseTo(0);
        expect(rowHeight).toBe(Math.max(48, height + 2 * space.sm));
    });
});
