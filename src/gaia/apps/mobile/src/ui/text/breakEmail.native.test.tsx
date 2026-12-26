// Copyright(C) 2026 Advanced Micro Devices, Inc. All rights reserved.
// SPDX-License-Identifier: MIT

import { render, screen } from '@testing-library/react-native';
import type { ReactNode } from 'react';
import { Platform } from 'react-native';

import { atFontScale } from '@/test-support/fontScale';
import { Text, ThemeProvider } from '@/ui';

import { breakEmails } from './breakEmail';

const describeNative = Platform.OS === 'web' ? describe.skip : describe;
const wrap = ({ children }: { children: ReactNode }) => <ThemeProvider>{children}</ThemeProvider>;
const Z = '\u200B';

describe('breakEmails', () => {
    it.each([
        ['ada@example.com', `ada@${Z}example${Z}.com`],
        ['Signed in as a.b@example.co.uk.', `Signed in as a${Z}.b@${Z}example${Z}.co${Z}.uk.`],
        ['No address here. v1.2 @here', 'No address here. v1.2 @here'],
    ])('%s breaks only at @ or a dot of an address', (text, shown) => {
        expect(breakEmails(text)).toBe(shown);
    });
});

describeNative('an address in text', () => {
    afterEach(() => jest.restoreAllMocks());

    it('gets its break points at large sizes, and is spoken as written', async () => {
        atFontScale(3.1);
        await render(<Text testID="t">ada@example.com</Text>, { wrapper: wrap });
        expect(screen.getByTestId('t').props.children).toBe(`ada@${Z}example${Z}.com`);
        expect(screen.getByTestId('t').props.accessibilityLabel).toBe('ada@example.com');
    });

    it('is left exact where a person can copy it', async () => {
        atFontScale(3.1);
        await render(<Text selectable testID="t">ada@example.com</Text>, { wrapper: wrap });
        expect(screen.getByTestId('t').props.children).toBe('ada@example.com');
    });
});
