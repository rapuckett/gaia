// Copyright(C) 2026 Advanced Micro Devices, Inc. All rights reserved.
// SPDX-License-Identifier: MIT

import { fireEvent, render, screen } from '@testing-library/react-native';
import { Platform } from 'react-native';

import { ListRow, Text, ThemeProvider } from '@/ui';

const describeNative = Platform.OS === 'web' ? describe.skip : describe;

const NAME = 'Quarterly report for the planning offsite final draft.docx';

const row = (trailing: string) => (
    <ThemeProvider>
        <ListRow title={NAME} titleEllipsize="middle" trailing={<Text>{trailing}</Text>} />
    </ThemeProvider>
);

/** A test has no layout, so the room the row gives the name is reported by hand. */
const room = (width: number) => fireEvent(screen.getByTestId('file-name-box'), 'layout', { nativeEvent: { layout: { x: 0, y: 0, width, height: 20 } } });

describeNative('a file name in a row whose trailing control changes', () => {
    it('is cut again for less room and comes back whole with more', async () => {
        const view = await render(row('one'));
        await room(1000);
        expect(screen.getByText(NAME)).toBeTruthy();

        await view.rerender(row('one, two and three'));
        await room(200);
        expect(screen.getByText(/….*\.docx$/)).toBeTruthy();
        expect(screen.queryByText(NAME)).toBeNull();

        await view.rerender(row('one'));
        await room(1000);
        expect(screen.getByText(NAME)).toBeTruthy();
    });
});
