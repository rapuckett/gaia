// Copyright(C) 2026 Advanced Micro Devices, Inc. All rights reserved.
// SPDX-License-Identifier: MIT

import { render, screen } from '@testing-library/react-native';
import type { ReactNode } from 'react';
import { Platform } from 'react-native';

import * as useT from '@/i18n/useT';
import { atFontScale } from '@/test-support/fontScale';

import { ThemeProvider } from '../theme/ThemeProvider';
import { germanBreaks } from './germanBreaks';
import { Text } from './Text';

const describeNative = Platform.OS === 'web' ? describe.skip : describe;

const wrap = ({ children }: { children: ReactNode }) => <ThemeProvider>{children}</ThemeProvider>;
const SHY = '\u00AD';

describe('germanBreaks', () => {
    it('marks the listed words and leaves every other word whole', () => {
        expect(germanBreaks('Modellserver-Einstellungen')).toBe(`Mo${SHY}dell${SHY}ser${SHY}ver-Ein${SHY}stel${SHY}lun${SHY}gen`);
        expect(germanBreaks('Das Wesentliche und Dein Schreibtisch')).toBe(`Das Wesent${SHY}li${SHY}che und Dein Schreibtisch`);
    });
});

describeNative('German text at large sizes', () => {
    afterEach(() => jest.restoreAllMocks());

    const show = async (locale: string, scale: number) => {
        atFontScale(scale);
        jest.spyOn(useT, 'useLocaleCode').mockReturnValue(locale);
        await render(<Text testID="t">Benachrichtigungen aktivieren</Text>, { wrapper: wrap });
        return screen.getByTestId('t').props;
    };

    it('may break a long word, on Android too, and is spoken plain', async () => {
        const props = await show('de', 3.1);
        expect(props.children).toBe(`Be${SHY}nach${SHY}rich${SHY}ti${SHY}gun${SHY}gen aktivieren`);
        expect(props.android_hyphenationFrequency).toBe('normal');
        expect(props.textBreakStrategy).toBe('simple');
        expect(props.accessibilityLabel).toBe('Benachrichtigungen aktivieren');
    });

    it.each([
        ['at the usual size', 'de', 1],
        ['in another language', 'en', 3.1],
    ])('is left alone %s', async (_when, locale, scale) => {
        const props = await show(locale, scale);
        expect(props.children).toBe('Benachrichtigungen aktivieren');
        expect(props.android_hyphenationFrequency).toBeUndefined();
    });
});

describeNative('a path of screens', () => {
    it('keeps each › with the step before it', async () => {
        await render(<Text testID="t">Einstellungen › Sicherheit und Datenschutz</Text>, { wrapper: wrap });
        expect(screen.getByTestId('t').props.children).toBe('Einstellungen\u00A0› Sicherheit und Datenschutz');
    });
});
