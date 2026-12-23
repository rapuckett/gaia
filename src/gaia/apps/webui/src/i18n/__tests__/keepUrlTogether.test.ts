// Copyright(C) 2026 Advanced Micro Devices, Inc. All rights reserved.
// SPDX-License-Identifier: MIT

import { describe, expect, it } from 'vitest';

import { keepUrlTogether, stripIsolates } from '../registry';

const URL = 'http://192.168.1.20:13305';

describe('keepUrlTogether', () => {
    it('gives back the URL once isolates and joiners are stripped', () => {
        expect(stripIsolates(keepUrlTogether(URL)).replace(/⁠/g, '')).toBe(URL);
    });

    it('leaves no breakable position between characters', () => {
        const chars = Array.from(stripIsolates(keepUrlTogether(URL)));
        chars.forEach((c, i) => {
            if (c !== '⁠' && i < chars.length - 1) expect(chars[i + 1]).toBe('⁠');
        });
    });
});
