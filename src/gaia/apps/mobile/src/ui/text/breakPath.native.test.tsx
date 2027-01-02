// Copyright(C) 2026 Advanced Micro Devices, Inc. All rights reserved.
// SPDX-License-Identifier: MIT

import { render, screen } from '@testing-library/react-native';
import type { ReactNode } from 'react';
import { Platform } from 'react-native';

import { Text, ThemeProvider } from '@/ui';

import { breakPath, wholeFolderNames } from './breakPath';

const wrap = ({ children }: { children: ReactNode }) => <ThemeProvider>{children}</ThemeProvider>;
const Z = '\u200B';
const describeNative = Platform.OS === 'web' ? describe.skip : describe;

describe('breakPath', () => {
    it.each([
        ['/Users/me/notes.txt', `/Users/${Z}me/${Z}notes.txt`],
        ['C:\\Users\\me\\a-b.txt', `C:\\${Z}Users\\${Z}me\\${Z}a-b.txt`],
        ['\u2066/srv/data/\u2069', `\u2066/srv/${Z}data/\u2069`],
        ['\\\\pc\\share', `\\\\pc\\${Z}share`],
        ['notes.txt', 'notes.txt'],
    ])('%s breaks only between folders and still reads the same', (path, shown) => {
        expect(breakPath(path)).toBe(shown);
        expect(breakPath(path).split(Z).join('')).toBe(path);
    });
});

describe('wholeFolderNames', () => {
    const N = '\u00a0';

    it.each([
        ['[a home folder]/Documents', `[a${N}home${N}folder]/Documents`],
        ['[your home folder]\\a b\\[a home folder]', `[your${N}home${N}folder]\\a b\\[a${N}home${N}folder]`],
        ["saved in [GAIA's folder] today", `saved in [GAIA's${N}folder] today`],
        ['[redacted]/my home folder', '[redacted]/my home folder'],
    ])('%s keeps each stand-in on one line', (path, shown) => {
        expect(wholeFolderNames(path)).toBe(shown);
    });

    it('leaves the line breaks of a path as they are', () => {
        expect(breakPath('[a home folder]/x')).toBe(`[a home folder]/${Z}x`);
        expect(breakPath(wholeFolderNames('[a home folder]/x'))).toBe(`[a\u00a0home\u00a0folder]/${Z}x`);
    });
});

describeNative('Text path', () => {
    it('speaks the exact path', async () => {
        await render(<Text path testID="p">/a/b</Text>, { wrapper: wrap });
        expect(screen.getByTestId('p').props.children).toBe(`/a/${Z}b`);
        expect(screen.getByTestId('p').props.accessibilityLabel).toBe('/a/b');
    });

    it('leaves selectable text exact, since a person can copy it', async () => {
        await render(<Text path selectable testID="p">/a/b</Text>, { wrapper: wrap });
        expect(screen.getByTestId('p').props.children).toBe('/a/b');
    });
});
