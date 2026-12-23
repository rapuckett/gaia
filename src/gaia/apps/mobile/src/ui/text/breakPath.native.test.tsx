// Copyright(C) 2026 Advanced Micro Devices, Inc. All rights reserved.
// SPDX-License-Identifier: MIT

import { render, screen } from '@testing-library/react-native';
import type { ReactNode } from 'react';
import { Platform } from 'react-native';

import { Text, ThemeProvider } from '@/ui';

import { breakPath } from './breakPath';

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
