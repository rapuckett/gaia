// Copyright(C) 2026 Advanced Micro Devices, Inc. All rights reserved.
// SPDX-License-Identifier: MIT

import { fireEvent, render, screen } from '@testing-library/react-native';
import type { ReactNode } from 'react';
import { Platform, StyleSheet, Text as RNText, type ViewStyle } from 'react-native';
import { SafeAreaProvider } from 'react-native-safe-area-context';

import { AX_FONT_SCALE, atFontScale } from '@/test-support/fontScale';
import { ThemeProvider } from '@/ui';
import { TITLE_MAX_FONT_SCALE } from '@/ui/theme/a11y';
import { radius } from '@/ui/tokens/generated';

import { ChoiceList } from './ChoiceList';

const describeNative = Platform.OS === 'web' ? describe.skip : describe;

const wrap = ({ children }: { children: ReactNode }) => (
    <SafeAreaProvider initialMetrics={{ frame: { x: 0, y: 0, width: 390, height: 800 }, insets: { top: 0, left: 0, right: 0, bottom: 0 } }}>
        <ThemeProvider>{children}</ThemeProvider>
    </SafeAreaProvider>
);

describeNative('ChoiceList', () => {
    it('centers the mark on the first line at the default text size, with no hand-tuned offset', async () => {
        await render(<ChoiceList testID="pick" value="a" options={[{ value: 'a', label: 'A', description: 'more' }]} onChange={jest.fn()} />, { wrapper: wrap });
        const box = StyleSheet.flatten(screen.getByTestId('first-line').props.style);
        expect(box.marginTop).toBe(8);
        expect(box.minHeight).toBeGreaterThan(0);
        const mark = StyleSheet.flatten(screen.getByTestId('first-line').props.children.props.style);
        expect(mark.marginTop).toBeUndefined();
    });

    it('keeps the mark on the first line at large text', async () => {
        atFontScale(AX_FONT_SCALE);
        await render(<ChoiceList testID="pick" value="a" options={[{ value: 'a', label: 'A' }]} onChange={jest.fn()} />, { wrapper: wrap });
        const box = StyleSheet.flatten(screen.getByTestId('first-line').props.style);
        expect(box.marginTop).toBe(8);
        const mark = StyleSheet.flatten(screen.getByTestId('first-line').props.children.props.style);
        expect(mark.marginTop).toBeUndefined();
        jest.restoreAllMocks();
    });

    it.each([
        [0.8, 1],
        [1, 1],
        [1.5, 1.5],
        [AX_FONT_SCALE, TITLE_MAX_FONT_SCALE],
    ])('draws the box, its check and the radio dot for text at %d at %d times their size', async (text, scale) => {
        atFontScale(text);
        const options = [{ value: 'a', label: 'A' }];
        const mark = () => screen.getByTestId('first-line').props.children;
        const size = (node: { props: { style: object } }) => {
            const { width, height, borderRadius } = StyleSheet.flatten<ViewStyle>(node.props.style) ?? {};
            return [width, height, borderRadius];
        };
        const radio = await render(<ChoiceList value="a" options={options} onChange={jest.fn()} />, { wrapper: wrap });
        expect(size(mark()).slice(0, 2)).toEqual([22 * scale, 22 * scale]);
        expect(size(mark().props.children[1])).toEqual([10 * scale, 10 * scale, 5 * scale]);
        await radio.unmount();

        const onChange = jest.fn();
        await render(<ChoiceList testID="pick" multiple value={['a']} options={options} onChange={onChange} />, { wrapper: wrap });
        expect(size(mark())).toEqual([22 * scale, 22 * scale, radius.sm * scale]);
        expect(mark().props.children[0].props.size).toBe(16 * scale);
        // The whole row is the target, so the mark has none of its own.
        expect(screen.getAllByRole('checkbox')).toHaveLength(1);
        await fireEvent.press(screen.getByTestId('first-line'));
        expect(onChange).toHaveBeenCalledWith([]);
        jest.restoreAllMocks();
    });

    it('draws a second line of its own, and reads the description instead', async () => {
        const options = [{ value: 'a', label: 'A', description: 'spoken', drawn: <RNText>drawn</RNText> }];
        await render(<ChoiceList multiple value={[]} options={options} onChange={jest.fn()} />, { wrapper: wrap });
        screen.getByText('drawn');
        expect(screen.queryByText('spoken')).toBeNull();
        screen.getByRole('checkbox', { name: 'A. spoken' });
    });

    it('gives each option a stable id and picks it on press', async () => {
        const onChange = jest.fn();
        await render(<ChoiceList testID="pick" options={[{ value: 'a', label: 'A' }, { value: 'b', label: 'B' }]} onChange={onChange} />, { wrapper: wrap });
        expect(screen.getByTestId('pick')).toBeTruthy();
        await fireEvent.press(screen.getByTestId('pick-option-b'));
        expect(onChange).toHaveBeenCalledWith('b');
    });

    it('shows one spinner, for the busy row, and announces that row busy', async () => {
        await render(<ChoiceList testID="pick" value="b" options={[{ value: 'a', label: 'A' }, { value: 'b', label: 'B', busy: true }]} onChange={jest.fn()} />, { wrapper: wrap });
        const spinners = (id: string) => (JSON.stringify(screen.getByTestId(id).toJSON?.() ?? null).match(/ActivityIndicator/g) ?? []).length;
        expect(spinners('pick-option-b')).toBe(1);
        expect(spinners('pick-option-a')).toBe(0);
        expect(screen.getByTestId('pick-option-b')).toBeBusy();
        expect(screen.getByTestId('pick-option-a')).not.toBeBusy();
    });

    it('lets a long busy label shrink so its spinner stays on the row', async () => {
        await render(<ChoiceList testID="pick" value="a" options={[{ value: 'a', label: 'word '.repeat(40).trim(), busy: true }]} onChange={jest.fn()} />, { wrapper: wrap });
        const label = StyleSheet.flatten(screen.getByTestId('pick-option-a-label').props.style);
        expect(label).toMatchObject({ flexShrink: 1, minWidth: 0 });
        expect(JSON.stringify(screen.getByTestId('pick-option-a').toJSON?.() ?? null)).toContain('ActivityIndicator');
    });

    it('shows a note under a disabled row\'s description, in the warning tone, and says it too', async () => {
        const options = [{ value: 'a', label: 'A', description: 'Detail', disabled: true, note: { text: 'Needs 8 GB; this phone has 4 GB.', tone: 'warning' as const } }];
        await render(<ChoiceList testID="pick" value="b" options={options} onChange={jest.fn()} />, { wrapper: wrap });
        expect(screen.getByText('Detail')).toBeTruthy();
        expect(screen.getByTestId('pick-option-a-note')).toHaveTextContent('Needs 8 GB; this phone has 4 GB.');
        expect(screen.getByRole('radio', { name: 'A. Detail Needs 8 GB; this phone has 4 GB.' })).toBeDisabled();
    });

    it('shows a success note under the description, and says it too', async () => {
        const options = [{ value: 'a', label: 'A', description: 'Detail', note: { text: 'Downloaded', tone: 'success' as const } }];
        await render(<ChoiceList testID="pick" value="a" options={options} onChange={jest.fn()} />, { wrapper: wrap });
        expect(screen.getByTestId('pick-option-a-note')).toHaveTextContent('Downloaded');
        expect(StyleSheet.flatten(screen.getByTestId('pick-option-a-note').props.style).color).not.toBe(
            StyleSheet.flatten(screen.getByText('Detail').props.style).color,
        );
        expect(screen.getByRole('radio', { name: 'A. Detail Downloaded' })).toBeTruthy();
    });
});
