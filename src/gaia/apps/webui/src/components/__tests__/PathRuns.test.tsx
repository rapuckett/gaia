// Copyright(C) 2026 Advanced Micro Devices, Inc. All rights reserved.
// SPDX-License-Identifier: MIT

import { render } from '@testing-library/react';
import { describe, expect, it } from 'vitest';
import { PathRuns } from '../IsolatedRuns';

const parts = (text: string) => [...render(<PathRuns text={text} />).container.querySelectorAll('.path-part')].map((part) => part.textContent);

describe('PathRuns', () => {
    it.each<[string, string[]]>([
        ['/Users/ada/notes.md', ['/Users/', 'ada/', 'notes.md']],
        ['C:\\Users\\ada\\tide notes', ['C:\\', 'Users\\', 'ada\\', 'tide notes']],
        ['\\\\server\\share', ['\\\\server\\', 'share']],
        ['a//b/', ['a//', 'b/']],
        ['notes.md', ['notes.md']],
        ['///', ['///']],
    ])('breaks %s only after a separator with a name on both sides', (path, shown) => {
        expect(parts(path)).toEqual(shown);
    });

    it('draws a path of very many separators at once', () => {
        const long = `a${'/'.repeat(400_000)}`;
        const start = performance.now();
        expect(parts(long)).toEqual([long]);
        expect(performance.now() - start).toBeLessThan(10_000);
    });
});
