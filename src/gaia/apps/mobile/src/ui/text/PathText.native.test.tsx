// Copyright(C) 2026 Advanced Micro Devices, Inc. All rights reserved.
// SPDX-License-Identifier: MIT

import { render, screen } from '@testing-library/react-native';
import type { ReactNode } from 'react';
import { Platform } from 'react-native';

import { atFontScale } from '@/test-support/fontScale';
import { PathText, ThemeProvider } from '@/ui';

import { pathParts } from './PathText';

const describeNative = Platform.OS === 'web' ? describe.skip : describe;
const wrap = ({ children }: { children: ReactNode }) => <ThemeProvider>{children}</ThemeProvider>;

describe('pathParts', () => {
    it.each([
        ['/Users/me/GAIA demo/notes.txt', ['/Users/', 'me/', 'GAIA demo/', 'notes.txt']],
        ['C:\\Users\\me', ['C:\\', 'Users\\', 'me']],
        ['\\\\pc\\share\\', ['\\\\pc\\', 'share\\']],
        ['notes.txt', ['notes.txt']],
        ['/', ['/']],
    ])('splits %s only after a separator', (path, parts) => {
        expect(pathParts(path)).toEqual(parts);
    });
});

describeNative('PathText at the largest text sizes', () => {
    afterEach(() => jest.restoreAllMocks());

    it('keeps each folder on one line, cut in the middle, and speaks the whole path', async () => {
        atFontScale(3.1);
        await render(<PathText testID="p">/Users/quarterly-reports</PathText>, { wrapper: wrap });
        const part = screen.getByText('quarterly-reports');
        expect(part.props.numberOfLines).toBe(1);
        expect(part.props.ellipsizeMode).toBe('middle');
        expect(screen.getByTestId('p').props.accessibilityLabel).toBe('/Users/quarterly-reports');
    });
});
