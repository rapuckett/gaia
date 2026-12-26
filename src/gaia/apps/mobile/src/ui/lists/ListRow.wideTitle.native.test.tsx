// Copyright(C) 2026 Advanced Micro Devices, Inc. All rights reserved.
// SPDX-License-Identifier: MIT

import { fireEvent, render, screen, within } from '@testing-library/react-native';
import type { ReactNode } from 'react';
import { Platform, Text as RNText } from 'react-native';
import { SafeAreaProvider } from 'react-native-safe-area-context';

import { atFontScale } from '@/test-support/fontScale';

import { IconButton } from '../controls/IconButton';
import { Ellipsis } from '../icons';
import { ThemeProvider } from '../theme/ThemeProvider';
import { ListRow } from './ListRow';

const describeNative = Platform.OS === 'web' ? describe.skip : describe;

const wrap = ({ children }: { children: ReactNode }) => (
    <SafeAreaProvider initialMetrics={{ frame: { x: 0, y: 0, width: 320, height: 568 }, insets: { top: 0, left: 0, right: 0, bottom: 0 } }}>
        <ThemeProvider>{children}</ThemeProvider>
    </SafeAreaProvider>
);

describeNative('a row whose title is in the person’s own words', () => {
    afterEach(() => jest.restoreAllMocks());

    const open = jest.fn();
    const more = jest.fn();
    const show = (scale: number) => {
        atFontScale(scale);
        return render(
            <ListRow title="Summarize the report" wideTitle onPress={open} leading={<RNText>mark</RNText>} trailing={<IconButton icon={Ellipsis} label="More" onPress={more} />} />,
            { wrapper: wrap },
        );
    };

    it('at large text puts the mark and the button under the title, both still working', async () => {
        await show(3.1);
        const wide = within(screen.getByTestId('list-row-wide'));
        expect(wide.getByText('Summarize the report')).toBeTruthy();
        expect(wide.getByText('mark')).toBeTruthy();
        await fireEvent.press(screen.getByRole('button', { name: 'More' }));
        await fireEvent.press(screen.getByText('Summarize the report'));
        expect(more).toHaveBeenCalledTimes(1);
        expect(open).toHaveBeenCalledTimes(1);
    });

    it('is one row at the usual size', async () => {
        await show(1);
        expect(screen.queryByTestId('list-row-wide')).toBeNull();
    });

    it.each([
        ['that fit on one line', 'Ready', true],
        ['too long for one', 'Has a question and then a great many more words about it than one line can hold', false],
    ])('puts the mark before status words %s', async (_what, word, inline) => {
        atFontScale(2);
        await render(<ListRow title="Trip" wideTitle onPress={open} statusText={word} statusLine={<RNText>{word}</RNText>} leading={<RNText>mark</RNText>} trailing={<IconButton icon={Ellipsis} label="More" onPress={more} />} />, { wrapper: wrap });
        expect(screen.queryByTestId('list-row-status') !== null).toBe(inline);
        expect(screen.getByRole('button', { name: 'More' })).toBeTruthy();
        if (inline) expect(within(screen.getByTestId('list-row-status')).getByText('mark')).toBeTruthy();
    });
});
