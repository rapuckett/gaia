// Copyright(C) 2026 Advanced Micro Devices, Inc. All rights reserved.
// SPDX-License-Identifier: MIT

import { translator } from '@/i18n/useT';

import { partlyAdded } from './partlyAdded';

const bare = (text: string) => text.replace(/[\u2066-\u2069]/g, '');
const names = (n: number) => Array.from({ length: n }, (_, i) => `f${i + 1}.pdf`);

describe('partlyAdded', () => {
    it('names three files on each side, then counts the rest', () => {
        const t = translator('en');
        expect(bare(partlyAdded(t, names(3), names(4)))).toBe('Added: f1.pdf, f2.pdf, f3.pdf. Not added: f1.pdf, f2.pdf, f3.pdf and 1 more.');
        expect(bare(partlyAdded(t, names(8), names(1)))).toBe('Added: f1.pdf, f2.pdf, f3.pdf and 5 more. Not added: f1.pdf.');
        expect(bare(partlyAdded(t, [], names(2)))).toBe('Not added: f1.pdf, f2.pdf.');
    });

    it.each(['de', 'ar', 'es-419', 'pt-BR'])('counts one and several in %s', (locale) => {
        const t = translator(locale);
        expect(partlyAdded(t, [], names(4))).toContain('1');
        expect(partlyAdded(t, [], names(9))).toContain('6');
    });

    it('keeps each file name its own island in Arabic', () => {
        const text = partlyAdded(translator('ar'), names(1), names(4));
        for (const name of names(3)) expect(text).toMatch(new RegExp(`[\\u2066-\\u2068]${name}\\u2069`));
    });
});
