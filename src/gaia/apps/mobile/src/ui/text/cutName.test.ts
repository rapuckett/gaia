// Copyright(C) 2026 Advanced Micro Devices, Inc. All rights reserved.
// SPDX-License-Identifier: MIT

import { clusters, cutName, nameWidth } from './cutName';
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

test('a cut never parts a letter from its mark, or splits an emoji', () => {
    const family = '\u{1F468}\u200D\u{1F469}\u200D\u{1F467}';
    const flag = '\u{1F1F5}\u{1F1F9}';
    const whole = ['e\u0301', '\u0628\u064E', family, flag, '\u{1F44D}\u{1F3FD}', '\u2764\uFE0F'];
    expect(clusters(whole.join(''))).toEqual(whole);

    const name = `${whole.join('').repeat(8)}.pdf`;
    for (let room = 120; room <= 600; room += 37) {
        const [line] = cutName(name, room, font).text;
        const [head, tail] = line!.split('\u2026');
        const pieces = [...clusters(head!), ...clusters(tail!.replace(/\.pdf$/, ''))];
        for (const piece of pieces) expect(whole).toContain(piece);
    }
});

test('an Arabic name is measured by its own letters, not a whole em each', () => {
    const name = '\u062A\u0642\u0631\u064A\u0631 \u0627\u0644\u0631\u0628\u0639.pdf';
    expect(nameWidth(name, font)).toBeLessThan(wordWidth(name, font));
    expect(nameWidth('\u0628\u064E', font)).toBe(nameWidth('\u0628', font));
    expect(cutName(name, nameWidth(name, font), font)).toEqual({ text: [name], cut: false });
});
