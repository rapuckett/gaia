// Copyright(C) 2026 Advanced Micro Devices, Inc. All rights reserved.
// SPDX-License-Identifier: MIT

import { cutName } from './cutName';
import { wordWidth } from './fitBreaks';

const NAME = 'Quarterly report for the planning offsite final draft.docx';
const font = { size: 50, heavy: false };

test.each([[1, 250], [1, 200], [2, 250], [2, 288]])('%i line(s) of %i points keep the extension and fit', (lines, room) => {
    const { text, cut } = cutName(NAME, room, font, lines);
    expect(cut).toBe(true);
    expect(text.length).toBeLessThanOrEqual(lines);
    expect(text[text.length - 1]).toMatch(/….*\.docx$/);
    for (const line of text) expect(wordWidth(line, font)).toBeLessThanOrEqual(room);
});

test('a name that fits its lines is left whole', () => {
    expect(cutName('plan.md', 300, font)).toEqual({ text: ['plan.md'], cut: false });
    const two = cutName('trip plan lisbon.md', 250, font, 2);
    expect(two.cut).toBe(false);
    expect(two.text.join(' ')).toBe('trip plan lisbon.md');
});
