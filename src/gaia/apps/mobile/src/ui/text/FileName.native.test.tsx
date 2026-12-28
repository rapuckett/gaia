// Copyright(C) 2026 Advanced Micro Devices, Inc. All rights reserved.
// SPDX-License-Identifier: MIT

import { fireEvent, render, screen } from '@testing-library/react-native';
import type { ReactNode } from 'react';
import { Platform } from 'react-native';

import { FileName, ListRow, Text, ThemeProvider } from '@/ui';

import { DirectionOverride } from '@/i18n/useT';
import { AX_FONT_SCALE, atFontScale } from '@/test-support/fontScale';

const describeNative = Platform.OS === 'web' ? describe.skip : describe;

const NAME = 'Quarterly report for the planning offsite final draft.docx';

const row = (trailing: string) => (
    <ThemeProvider>
        <ListRow title={NAME} titleFile trailing={<Text>{trailing}</Text>} />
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

const inApp = (code: string, node: ReactNode) => (
    <DirectionOverride.Provider value={code === 'ar' ? 'rtl' : 'ltr'}>
        <ThemeProvider>{node}</ThemeProvider>
    </DirectionOverride.Provider>
);
const drawn = () => (screen.getByTestId('name').props.children as string);
const LRI = '\u2066';
const PDI = '\u2069';
const ARABIC = 'تقرير.pdf';
const LONG_ARABIC = 'التقرير الفصلي للتخطيط السنوي للمكاتب الإقليمية.pdf';

describeNative('a file name reads left to right, its extension at the right end', () => {
    it.each([
        ['a short Arabic name', ARABIC],
        ['a Latin name', 'plan.pdf'],
        ['a name starting with digits', '2026 تقرير.pdf'],
        ['a mixed name', 'تقرير Q3 final.pdf'],
    ])('%s, in an Arabic app', async (_what, name) => {
        await render(inApp('ar', <FileName testID="name">{name}</FileName>));
        expect(drawn()).toBe(`${LRI}${name}${PDI}`);
    });

    it('an Arabic name in an English app', async () => {
        await render(inApp('en', <FileName testID="name">{ARABIC}</FileName>));
        expect(drawn()).toBe(`${LRI}${ARABIC}${PDI}`);
    });

    // Nothing to fence: in a left-to-right line these already read left to right.
    it.each(['plan.pdf', '2026 report.pdf', 'Q3 تقرير.pdf'])('%s in an English app is drawn as it is', async (name) => {
        await render(inApp('en', <FileName testID="name">{name}</FileName>));
        expect(drawn()).toBe(name);
    });

    it.each(['en', 'ar'])('a long Arabic name in the %s app keeps its start and its extension', async (code) => {
        await render(inApp(code, <FileName testID="name">{LONG_ARABIC}</FileName>));
        await room(120);
        expect(drawn().startsWith(`${LRI}الت`)).toBe(true);
        expect(drawn()).toMatch(/….*\.pdf\u2069$/);
    });
});

describeNative('a file name on two lines', () => {
    it('is spoken whole even when nothing was left out', async () => {
        await render(inApp('en', <FileName testID="name" lines={2}>trip plan for lisbon.md</FileName>));
        await room(120);
        expect(drawn()).toContain('\n');
        expect(drawn()).not.toContain('…');
        expect(screen.getByTestId('name').props.accessibilityLabel).toBe('trip plan for lisbon.md');
    });
});

describeNative('a row title that only asks to be cut in the middle', () => {
    afterEach(() => jest.restoreAllMocks());

    it('is not a file name: large text shows all of it', async () => {
        atFontScale(AX_FONT_SCALE);
        await render(
            <ThemeProvider>
                <ListRow title={NAME} titleLines={2} titleEllipsize="middle" />
            </ThemeProvider>,
        );
        expect(screen.getByText(NAME).props.numberOfLines).toBeUndefined();
    });
});
