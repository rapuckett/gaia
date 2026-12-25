// Copyright(C) 2026 Advanced Micro Devices, Inc. All rights reserved.
// SPDX-License-Identifier: MIT

import { describe, expect, it } from 'vitest';
import { fold, searchSettings } from '../../components/settings/settingsSearch';
import { de } from '../../i18n/locales/de';
import { copyWithoutSoftHyphens, stripSoftHyphens } from '../softHyphen';

const SHY = '\u00AD';

describe('soft hyphens in German labels', () => {
    it('strips them for comparing and speaking', () => {
        expect(stripSoftHyphens(`Be${SHY}nach${SHY}rich${SHY}ti${SHY}gun${SHY}gen`)).toBe('Benachrichtigungen');
        expect(stripSoftHyphens('plain')).toBe('plain');
    });

    it('folds a hyphenated label to the same text as the plain word', () => {
        expect(fold(`Be${SHY}nach${SHY}rich${SHY}ti${SHY}gun${SHY}gen`, 'de')).toBe('benachrichtigungen');
    });

    it('finds a section whose German name is hyphenated, by its plain name', () => {
        const hits = searchSettings('Benachrichtigungen', 'de');
        expect(hits.some((h) => h.section === 'notifications')).toBe(true);
        expect(searchSettings('Berechtigungen', 'de').some((h) => h.section === 'permissions')).toBe(true);
    });

    it('copies the plain text when a selection holds soft hyphens', () => {
        const data = new Map<string, string>();
        let prevented = false;
        const event = { clipboardData: { setData: (type: string, value: string) => { data.set(type, value); } }, preventDefault: () => { prevented = true; } } as unknown as ClipboardEvent;
        expect(copyWithoutSoftHyphens(event, `Be${SHY}rech${SHY}ti${SHY}gun${SHY}gen`)).toBe(true);
        expect(data.get('text/plain')).toBe('Berechtigungen');
        expect(prevented).toBe(true);
    });

    it('leaves a selection without soft hyphens to the browser', () => {
        let prevented = false;
        const event = { clipboardData: { setData: () => {} }, preventDefault: () => { prevented = true; } } as unknown as ClipboardEvent;
        expect(copyWithoutSoftHyphens(event, 'Berechtigungen')).toBe(false);
        expect(prevented).toBe(false);
    });

    it('keeps them out of placeholders, search words and key-like values', () => {
        for (const [key, value] of Object.entries(de.messages)) {
            if (typeof value !== 'string' || !value.includes(SHY)) continue;
            expect(key, 'search words stay plain').not.toMatch(/\.words\./);
            for (const placeholder of value.matchAll(/\{[^}]*\}/g)) expect(placeholder[0], key).not.toContain(SHY);
            expect(value, key).not.toMatch(/\u00AD(?![A-Za-zÄÖÜäöüß])|(?<![A-Za-zÄÖÜäöüß])\u00AD/);
        }
    });
});
