// Copyright(C) 2026 Advanced Micro Devices, Inc. All rights reserved.
// SPDX-License-Identifier: MIT

import { clusters, cutName, nameWidth } from './cutName';
import { wordWidth } from './fitBreaks';

const NAME = 'Quarterly report for the planning offsite final draft.docx';
const font = { size: 50, heavy: false };

test.each([[1, 250], [1, 200], [2, 250], [2, 288]] as const)('%i line(s) of %i points keep the extension and fit', (lines, room) => {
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

test('a short start is kept wherever it fits, before any of the stem before the extension', () => {
    const name = 'Quarterly draft.pdf';
    // Room for the start of one and the end of the other, but not both.
    const room = wordWidth('Qua….pdf', font);
    expect(cutName(name, room, font).text).toEqual(['Qua….pdf']);
    for (let less = room; less >= wordWidth('Q….pdf', font); less -= 10) {
        expect(cutName(name, less, font).text[0]).toMatch(/^Q.*….*\.pdf$/);
    }
});

test('a long name on two lines keeps its start on the first and its end on the second', () => {
    const { text, cut } = cutName(NAME, 300, font, 2);
    expect(cut).toBe(true);
    expect(text).toHaveLength(2);
    expect(text[0]).toMatch(/^Quart[^…]*$/);
    expect(text[1]).toMatch(/^….*draft\.docx$|^….*t\.docx$/);
});

test.each(['Quarterly report for the planning offsite final draft.docx', 'screenshot_2026-11-12_of_the_whole_dashboard_page.png', 'supercalifragilisticexpialidociousnesses_and_more.pdf', 'x'.repeat(90) + '.pdf'])('a cut name carries one mark, on one line or two: %s', (name) => {
    for (let room = 150; room <= 600; room += 25) {
        for (const lines of [1, 2] as const) {
            const { text, cut } = cutName(name, room, font, lines);
            const marks = text.join('').split('…').length - 1;
            expect(marks).toBe(cut ? 1 : 0);
            if (cut && lines === 2) expect(text[1]!.startsWith('…')).toBe(true);
            expect(text[text.length - 1]!.endsWith(name.slice(name.lastIndexOf('.')))).toBe(true);
        }
    }
});

test('a name of several words never breaks before its extension', () => {
    const name = 'trip plan.markdown';
    for (let room = 230; room < wordWidth(name, font); room += 5) {
        const { text } = cutName(name, room, font, 2);
        expect(text[1]).not.toMatch(/^…?\.markdown$/);
    }
    expect(cutName(name, wordWidth('plan.markdown', font) + 2, font, 2)).toEqual({ text: ['trip', 'plan.markdown'], cut: false });
});

test('a name of one word breaks before its extension, never inside it', () => {
    const name = 'screenshot.markdown';
    expect(cutName(name, wordWidth('screenshot.mar', font), font, 2)).toEqual({ text: ['screenshot', '.markdown'], cut: false });
});

test('the mark stands for something left out, however narrow the line', () => {
    const name = 'trip plan.markdown';
    const room = wordWidth('trip plan', font) + 2;
    const { text, cut } = cutName(name, room, font, 2);
    expect(cut).toBe(true);
    expect(text.join('').replace('…', '').length).toBeLessThan(name.length);
});
