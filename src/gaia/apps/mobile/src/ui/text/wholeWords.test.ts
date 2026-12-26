// Copyright(C) 2026 Advanced Micro Devices, Inc. All rights reserved.
// SPDX-License-Identifier: MIT

import { splitLine } from './wholeWords';

describe('splitLine', () => {
    it.each([
        [['Summari', 'ze'], 0],
        [['Fix the ', 'printer'], -1],
        [['a well-', 'known path'], -1],
        [['one ', 'Antidisestabl', 'ishment'], 1],
        [['比较两份', '合同'], -1],
        [['Compare'], -1],
    ])('%j', (lines, index) => {
        expect(splitLine(lines)).toBe(index);
    });
});
