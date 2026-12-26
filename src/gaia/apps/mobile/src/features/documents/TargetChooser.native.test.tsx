// Copyright(C) 2026 Advanced Micro Devices, Inc. All rights reserved.
// SPDX-License-Identifier: MIT

import { render, screen } from '@testing-library/react-native';
import type { ReactNode } from 'react';
import { Platform, StyleSheet } from 'react-native';
import { SafeAreaProvider } from 'react-native-safe-area-context';

import { atFontScale } from '@/test-support/fontScale';
import { ThemeProvider } from '@/ui';
import { SheetHost } from '@/ui/overlays/SheetHost';

import { TargetChooser } from './TargetChooser';

const describeNative = Platform.OS === 'web' ? describe.skip : describe;

const wrap = ({ children }: { children: ReactNode }) => (
    <SafeAreaProvider initialMetrics={{ frame: { x: 0, y: 0, width: 320, height: 568 }, insets: { top: 0, left: 0, right: 0, bottom: 0 } }}>
        <ThemeProvider>
            <SheetHost>{children}</SheetHost>
        </ThemeProvider>
    </SafeAreaProvider>
);

const show = () => render(<TargetChooser chatTitle="Board prep" target="chat" onChange={() => {}} />, { wrapper: wrap });
const row = () => StyleSheet.flatten(screen.getByTestId('docs-target').props.style);

describeNative('where added documents go', () => {
    afterEach(() => jest.restoreAllMocks());

    it('is one line beside Change at the usual text size', async () => {
        atFontScale(1);
        await show();
        expect(row().flexWrap).toBeUndefined();
        expect(screen.getByTestId('docs-target-value').props.numberOfLines).toBe(1);
    });

    it('at large text shows the whole chat title and lets Change go underneath', async () => {
        atFontScale(3.1);
        await show();
        expect(row().flexWrap).toBe('wrap');
        const value = screen.getByTestId('docs-target-value');
        expect(value.props.numberOfLines).toBeUndefined();
        expect(value.props.maxFontSizeMultiplier).toBe(2);
        // No flex share: the title is as wide as its words, so Change wraps instead of squeezing it.
        for (let node = value.parent; node && node.props.testID !== 'docs-target'; node = node.parent) {
            expect(StyleSheet.flatten(node.props.style)?.flex).toBeUndefined();
        }
    });

    it.each([
        ['the new-chat line', null],
        ['the line in a chat', 'Board prep'],
    ])('%s stops at 2x', async (_what, chatTitle) => {
        atFontScale(3.1);
        await render(<TargetChooser chatTitle={chatTitle} target="next" onChange={() => {}} />, { wrapper: wrap });
        const line = screen.getByTestId(chatTitle === null ? 'docs-target' : 'docs-target-value');
        expect(line.props.maxFontSizeMultiplier).toBe(2);
    });
});
