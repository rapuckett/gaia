// Copyright(C) 2026 Advanced Micro Devices, Inc. All rights reserved.
// SPDX-License-Identifier: MIT

import { nameWidth } from '@/ui/text/cutName';

import { wholeName } from './wholeName';

const font = { size: 40, heavy: false };
const plain = (text: string) => text.replace(/\u200B/g, '').replace(/\u00A0/g, ' ').replace(/\u2011/g, '-');

test('a name that fits a line has nowhere to break', () => {
    const drawn = wholeName('trip-plan for lisbon.md', 2000, font);
    expect(drawn).toBe('trip\u2011plan\u00A0for\u00A0lisbon.md');
    expect(drawn).not.toMatch(/[ \-\u200B]/);
});

test('a wider name breaks between its words, its last word and extension together', () => {
    expect(wholeName('quarterly-report for lisbon.docx', 300, font)).toBe('quarterly-report for lisbon.docx');
});

test('a last word wider than a line may break before the extension, never inside it', () => {
    expect(wholeName('summary quarterlyplanningoffsite.tar-gz', 300, font)).toBe('summary quarterlyplanningoffsite\u200B.tar\u2011gz');
});

test.each(['plan.md', 'no extension at all in this long name', 'تقرير الربع.pdf', '.env', 'a b'])('%s keeps every character at any width', (name) => {
    for (let room = 20; room <= nameWidth(name, font) + 40; room += 17) {
        const drawn = wholeName(name, room, font);
        expect(plain(drawn)).toBe(name);
        expect(drawn).not.toContain('\u2026');
    }
});
