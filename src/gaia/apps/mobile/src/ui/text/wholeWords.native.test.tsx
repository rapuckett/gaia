// Copyright(C) 2026 Advanced Micro Devices, Inc. All rights reserved.
// SPDX-License-Identifier: MIT

import { fireEvent, render, screen } from '@testing-library/react-native';
import type { ReactNode } from 'react';
import { Platform, StyleSheet } from 'react-native';

import { atFontScale } from '@/test-support/fontScale';
import { ListRow, ThemeProvider } from '@/ui';

const describeNative = Platform.OS === 'web' ? describe.skip : describe;
const wrap = ({ children }: { children: ReactNode }) => <ThemeProvider>{children}</ThemeProvider>;

const TITLE = 'Compare two PDF contracts';
const laidOut = (...lines: string[]) => fireEvent(screen.getByText(TITLE), 'textLayout', { nativeEvent: { lines: lines.map((text) => ({ text })) } });
const title = () => screen.getByText(TITLE).props;

afterEach(() => jest.restoreAllMocks());

describeNative('a chat title at the largest text sizes', () => {
    beforeEach(() => atFontScale(3.1));

    it('is cut at its end rather than split inside a word', async () => {
        await render(<ListRow title={TITLE} titleLargeLines={2} />, { wrapper: wrap });
        expect(title().numberOfLines).toBe(2);
        await laidOut('Compar', 'e two…');
        expect(title().numberOfLines).toBe(1);
        expect(title().ellipsizeMode).toBe('tail');
    });

    it('keeps its two lines when they break between words', async () => {
        await render(<ListRow title={TITLE} titleLargeLines={2} />, { wrapper: wrap });
        await laidOut('Compare ', 'two PDF…');
        expect(title().numberOfLines).toBe(2);
    });

    it('is not shown before it has been laid out, so nothing re-wraps in view', async () => {
        await render(<ListRow title={TITLE} titleLargeLines={2} />, { wrapper: wrap });
        expect(StyleSheet.flatten(title().style).opacity).toBe(0);
        await laidOut('Compare ', 'two PDF…');
        expect(StyleSheet.flatten(title().style).opacity).toBeUndefined();
    });
});
