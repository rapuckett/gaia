// Copyright(C) 2026 Advanced Micro Devices, Inc. All rights reserved.
// SPDX-License-Identifier: MIT

import { stripIsolates } from '@webui/i18n/registry';
import { undoneText } from '@webui/utils/undoneText';

import type { SessionChanges } from '@/api/client.types';
import { GaiaApiError } from '@/api/errors';
import { translator } from '@/i18n/useT';

import { partialUndo, reviewHeadingText, sharedNameFolders, summaryText, totalText } from './changesText';

const changes = { totals: { files: 4, additions: 52, deletions: 22, uncounted: 0 } } as SessionChanges;

describe('Changes totals in Arabic', () => {
    it.each([
        ['total', totalText],
        ['summary', summaryText],
    ])('keep the %s signed counts as one left-to-right run', (_name, build) => {
        const text = build(changes, translator('ar'));
        expect(text).toContain('⁦+52 −22⁩');
    });
});

const files = (n: number, dir = 'f') => Array.from({ length: n }, (_, i) => `/work/${dir}${i}.txt`);
const result = (restored: number, removed: number, broughtBack = 0, kept = 0) => ({
    restored: [...files(restored), ...files(broughtBack, 'back')],
    removed: files(removed, 'new'),
    brought_back: files(broughtBack, 'back'),
    kept_folders: files(kept, 'dir'),
});

describe('undoneText', () => {
    const saved = Intl.PluralRules;
    beforeAll(() => {
        delete (Intl as any).PluralRules;
    });
    afterAll(() => {
        (Intl as any).PluralRules = saved;
    });

    it('counts each file once, as the desktop does', () => {
        expect(undoneText(result(1, 1, 2), translator('en'))).toBe('Put back 4 files: 1 restored, 1 deleted, 2 brought back.');
        expect(undoneText(result(0, 2), translator('en'))).toBe('Put back 2 files: 2 deleted.');
    });

    it('names a single file, also in a path the PC shortened for a phone', () => {
        const one = { restored: ['[your home folder]/Documents/q3 summary.md'], removed: [], brought_back: [], kept_folders: [] };
        expect(undoneText(one, translator('en'))).toBe('Put back q3 summary.md.');
    });

    it('reads an older PC, which sends no brought_back', () => {
        const older = { restored: files(2), removed: files(1, 'new'), kept_folders: [] };
        expect(undoneText(older, translator('en'))).toBe('Put back 3 files: 2 restored, 1 deleted.');
    });

    it.each([result(2, 0), result(0, 3), result(1, 1, 1), result(4, 11, 0, 2), result(0, 0)])('ar is one sentence with one gloss (%j)', (r) => {
        const flat = stripIsolates(undoneText(r, translator('ar')));
        expect(flat.match(/\(Put back|\(Undone/g)).toHaveLength(1);
        expect(flat).not.toContain('(, )');
    });

    it.each([
        [1, 'أُبقي على مجلد واحد'],
        [2, 'أُبقي على مجلدين'],
        [3, 'أُبقي على 3 مجلدات'],
        [11, 'أُبقي على 11 مجلدًا'],
    ])('ar agrees with %i kept folders', (n, phrase) => {
        expect(stripIsolates(undoneText(result(2, 0, 0, n), translator('ar')))).toContain(phrase);
    });
});

describe('a part-way undo', () => {
    const saved = Intl.PluralRules;
    beforeAll(() => {
        delete (Intl as any).PluralRules;
    });
    afterAll(() => {
        (Intl as any).PluralRules = saved;
    });
    const body = { status: 'undo_partial', message: 'm', put_back: 1, total: 3, not_changed: ['/w/b', '/w/c'] };
    const error = (over: object = {}) => new GaiaApiError(409, 'm', undefined, undefined, { ...body, ...over });

    it('reads the counts and the files', () => {
        expect(partialUndo(error())).toEqual({ putBack: 1, total: 3, notChanged: ['/w/b', '/w/c'] });
    });

    it.each([{ put_back: undefined }, { total: undefined }, { total: '3' }, { total: 0 }, { not_changed: undefined }, { not_changed: [] }, { not_changed: [7] }, { status: 'conflict' }])(
        'is not read from an answer with %j',
        (over) => {
            expect(partialUndo(error(over))).toBeNull();
        },
    );

    it.each([
        [1, 'من أصل ملف واحد'],
        [2, 'من أصل ملفين'],
        [3, 'من أصل 3 ملفات'],
        [11, 'من أصل 11 ملفًا'],
        [100, 'من أصل 100 ملف'],
    ])('ar agrees with %i files and glosses once', (n, phrase) => {
        const flat = stripIsolates(translator('ar').plural('turnUndo.partial', n, { a: 0 }));
        expect(flat).toContain(phrase);
        expect(flat.match(/\(GAIA put back/g)).toHaveLength(1);
    });

    it('says one file in the singular in English', () => {
        expect(translator('en').plural('turnUndo.partial', 1, { a: 0 })).toBe("GAIA put back 0 of 1 file. These weren't changed:");
    });
});

describe('sharedNameFolders', () => {
    it('gives only files sharing a name the shortest folders that tell them apart', () => {
        const folders = sharedNameFolders(['/w/2025/reports/q3.md', '/w/2026/reports/q3.md', 'C:\\w\\notes\\q3.md', '/w/other.md']);
        expect([...folders]).toEqual([
            ['/w/2025/reports/q3.md', '2025/reports'],
            ['/w/2026/reports/q3.md', '2026/reports'],
            ['C:\\w\\notes\\q3.md', 'notes'],
        ]);
    });
});

describe('chat totals', () => {
    const saved = Intl.PluralRules;
    beforeAll(() => {
        delete (Intl as any).PluralRules;
    });
    afterAll(() => {
        (Intl as any).PluralRules = saved;
    });
    const of = (n: number) => ({ totals: { files: n, additions: 52, deletions: 22, uncounted: 0 } }) as SessionChanges;

    it.each([totalText, summaryText, reviewHeadingText])('ar is one sentence with one gloss and the counts in one isolate', (build) => {
        const text = build(of(4), translator('ar'));
        const flat = stripIsolates(text);
        expect(flat).not.toContain('))');
        expect(flat.match(/\(/g)).toHaveLength(1);
        expect(flat.match(/\)/g)).toHaveLength(1);
        expect(text.match(/⁦\+52 −22⁩/g)).toHaveLength(2);
    });

    it('keeps the English line unchanged', () => {
        expect(totalText(of(4), translator('en'))).toBe('4 files changed, ⁦+52 −22⁩');
        expect(summaryText(of(1), translator('en'))).toBe('1 file · ⁦+52 −22⁩');
    });

    it.each([
        [1, 'ملف واحد'],
        [2, 'ملفان'],
        [3, '3 ملفات'],
        [11, '11 ملفًا'],
    ])('ar agrees with %i files', (n, phrase) => {
        expect(stripIsolates(summaryText(of(n), translator('ar')))).toContain(phrase);
    });
});
