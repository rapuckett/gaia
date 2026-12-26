// Copyright(C) 2026 Advanced Micro Devices, Inc. All rights reserved.
// SPDX-License-Identifier: MIT

import { describe, expect, it } from 'vitest';
import { stripIsolates } from '../../i18n/registry';
import { translator } from '../../i18n/translator';
import { undoCounts, undoneText } from '../undoneText';

const tEn = translator('en');
const result = (over: Partial<Parameters<typeof undoneText>[0]> = {}) => ({
    restored: [] as string[], removed: [] as string[], brought_back: [] as string[], kept_folders: [] as string[], ...over,
});

describe('undoneText', () => {
    it('accounts for every file of the turn, including a deleted file brought back', () => {
        // Four files: one edited, one created by the turn, two deleted by it. The old line said "restored 3, removed 1".
        const r = result({
            restored: ['/w/edited.txt', '/w/gone1.txt', '/w/gone2.txt'],
            brought_back: ['/w/gone1.txt', '/w/gone2.txt'],
            removed: ['/w/new.txt'],
        });
        const { a, b, c, s, n } = undoCounts(r);
        expect(n).toBe(4);
        expect(a + b + c + s).toBe(n);
        expect([a, b, c]).toEqual([1, 1, 2]);
        expect(undoneText(r, tEn)).toBe('Put back 4 files: 1 restored, 1 deleted, 2 brought back.');
    });

    it('shows only the non-zero parts, in order', () => {
        expect(undoneText(result({ restored: ['a', 'b'], brought_back: [] }), tEn)).toBe('Put back 2 files: 2 restored.');
        expect(undoneText(result({ removed: ['a', 'b'] }), tEn)).toBe('Put back 2 files: 2 deleted.');
        expect(undoneText(result({ restored: ['/x/a'], brought_back: ['/x/a'], removed: ['/x/b'] }), tEn)).toBe('Put back 2 files: 1 deleted, 1 brought back.');
    });

    it('names a single file', () => {
        expect(undoneText(result({ restored: ['C:\\work\\a.txt'] }), tEn)).toBe('Put back a.txt.');
        expect(undoneText(result({ restored: ['/w/a.txt'], brought_back: ['/w/a.txt'] }), tEn)).toBe('Put back a.txt.');
    });

    it('counts files left as they were and says so', () => {
        const r = result({ restored: ['a', 'b'], unchanged: 1 });
        expect(undoCounts(r).n).toBe(2);
        expect(undoneText(r, tEn)).toBe('Put back 2 files: 2 restored. 1 already matched.');
    });

    it('says so when every file already matched', () => {
        const r = result({ unchanged: 2 });
        expect(undoCounts(r)).toMatchObject({ n: 0, s: 2 });
        expect(undoneText(r, tEn)).toBe('Undone: no files needed changing. 2 already matched.');
        expect(undoneText(result({ restored: ['/w/a.txt'], unchanged: 1 }), tEn)).toBe('Put back a.txt. 1 already matched.');
    });

    it('says nothing about matched files when none were', () => {
        expect(undoneText(result({ restored: ['a', 'b'], unchanged: 0 }), tEn)).not.toContain('matched');
        expect(undoneText(result({ restored: ['a', 'b'], unchanged: 2 }), tEn)).toContain('2 already matched.');
    });

    it('keeps the kept-folders sentence', () => {
        expect(undoneText(result({ restored: ['a', 'b'], kept_folders: ['/w/d'] }), tEn)).toContain('Kept 1 folder it created');
    });

    it('reads right to left in Arabic', () => {
        const ar = translator('ar');
        const text = stripIsolates(undoneText(result({ restored: ['a', 'b', 'c'], brought_back: ['c'], removed: ['d'] }), ar));
        expect(text).toContain('أُعيدت الملفات (4): المستعادة 2، والمحذوفة 1، والمُرجعة 1.');
    });

    it('words every language with the same totals', () => {
        const r = result({ restored: ['a', 'b', 'c'], brought_back: ['c'], removed: ['d'] });
        for (const code of ['de', 'es-419', 'pt-BR']) {
            expect(stripIsolates(undoneText(r, translator(code)))).toMatch(/4/);
        }
        expect(stripIsolates(undoneText(r, translator('de')))).toContain('4 Dateien zurückgesetzt: 2 wiederhergestellt, 1 gelöscht, 1 zurückgeholt.');
    });
});
