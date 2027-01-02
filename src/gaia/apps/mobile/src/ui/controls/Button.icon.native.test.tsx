// Copyright(C) 2026 Advanced Micro Devices, Inc. All rights reserved.
// SPDX-License-Identifier: MIT

import { render, screen } from '@testing-library/react-native';
import type { ReactNode } from 'react';
import type { LucideIcon } from 'lucide-react-native';
import { Platform, StyleSheet, View } from 'react-native';

import { atFontScale } from '@/test-support/fontScale';
import { Button, Icon, ThemeProvider } from '@/ui';

const describeNative = Platform.OS === 'web' ? describe.skip : describe;
const wrap = ({ children }: { children: ReactNode }) => <ThemeProvider>{children}</ThemeProvider>;

type Node = { parent: Node | null; props: Record<string, unknown> };

// Stands in for a drawn glyph, so the size it is asked for can be read.
const Bell = ((props: { size: number }) => <View testID="glyph" hitSlop={props.size} />) as unknown as LucideIcon;
const sizeOf = () => screen.getByTestId('glyph', { includeHiddenElements: true }).props.hitSlop;

afterEach(() => jest.restoreAllMocks());

describeNative('Icon that grows with the text', () => {
    it.each([
        [1, 16],
        [1.25, 20],
        [3.1, 24],
    ])('at text size %s is %s pt, and no larger than 1.5x', async (scale, size) => {
        atFontScale(scale);
        await render(<Icon icon={Bell} size="sm" scaled />, { wrapper: wrap });
        expect(sizeOf()).toBe(size);
    });

    it('keeps its size unless asked to grow', async () => {
        atFontScale(3.1);
        await render(<Icon icon={Bell} size="sm" />, { wrapper: wrap });
        expect(sizeOf()).toBe(16);
    });
});

describeNative('a button icon beside a label that wraps', () => {
    it.each(['icon', 'iconEnd'] as const)('%s sits on the first line, not the middle of the block', async (side) => {
        atFontScale(3.1);
        await render(<Button {...{ [side]: Bell }} label="Read the provider's privacy policy" />, { wrapper: wrap });
        const box = screen.getByTestId('first-line') as unknown as Node;
        // The label's own top padding, so the icon drops by as much.
        expect(StyleSheet.flatten(box.props.style as never)).toMatchObject({ marginTop: 10 });
        let row = box.parent;
        while (row && StyleSheet.flatten(row.props.style as never)?.flexDirection !== 'row') row = row.parent;
        expect(StyleSheet.flatten(row!.props.style as never)?.alignItems).toBe('flex-start');
    });
});

describeNative("a button's text size", () => {
    const capOf = () => screen.getByText('Reconnect').props.maxFontSizeMultiplier;
    const markOf = () => StyleSheet.flatten(screen.getByTestId('first-line', { includeHiddenElements: true }).props.style).minHeight;

    it.each([
        [undefined, 2],
        [1.3, 1.3],
        [3, 3],
    ])('with maxScale %s the label stops at %sx and the icon stays on its line', async (maxScale, cap) => {
        atFontScale(3.1);
        await render(<Button icon={Bell} label="Reconnect" maxScale={maxScale} />, { wrapper: wrap });
        expect(capOf()).toBe(cap);
        expect(markOf()).toBe((StyleSheet.flatten(screen.getByText('Reconnect').props.style).lineHeight as number) * cap);
        expect(sizeOf()).toBe(16 * Math.min(cap, 1.5));
    });
});

describeNative('a busy button with an icon', () => {
    const boxOf = () => {
        const box = screen.queryByTestId('spinner-box', { includeHiddenElements: true });
        return box ? StyleSheet.flatten(box.props.style as never) : { width: sizeOf(), height: sizeOf() };
    };

    it.each([1, 3.1])("keeps the icon's box at text size %s, so the button does not resize", async (scale) => {
        atFontScale(scale);
        const view = await render(<Button icon={Bell} label="Reconnect" />, { wrapper: wrap });
        const idle = boxOf();
        await view.rerender(<Button icon={Bell} label="Reconnect" busy />);
        const busy = boxOf();
        expect(screen.queryByTestId('glyph', { includeHiddenElements: true })).toBeNull();
        expect(busy).toMatchObject({ width: idle.width, height: idle.height });
        expect(busy.width).toBe(16 * Math.min(Math.max(scale, 1), 1.5));
    });

    it('keeps the plain spinner when there is no icon', async () => {
        await render(<Button label="Reconnect" busy />, { wrapper: wrap });
        expect(screen.queryByTestId('spinner-box', { includeHiddenElements: true })).toBeNull();
    });

    it('still reports busy to a screen reader', async () => {
        await render(<Button icon={Bell} label="Reconnect" busy />, { wrapper: wrap });
        expect(screen.getByRole('button', { name: 'Reconnect' })).toBeBusy();
    });
});
