// Copyright(C) 2026 Advanced Micro Devices, Inc. All rights reserved.
// SPDX-License-Identifier: MIT

// What a run without the images it couldn't send says, in the app's own language.

import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import { describe, expect, it } from 'vitest';
import { en } from '../../i18n/locales/en';
import { stripIsolates } from '../../i18n/registry';
import { translator } from '../../i18n/translator';
import { localizeUnreadImages, splitUnreadImages } from '../unreadImages.core';

const TO_PROVIDER = "Images GAIA didn't read: chart.png, scan.v2.pdf. When GAIA works on its own, it sends images to Fireworks AI only if you choose a model from Fireworks AI in Settings › Models › Reading images.";
const TO_AMD = TO_PROVIDER.replaceAll('Fireworks AI', 'the AMD LLM Gateway');
const UNPLACED = "Images GAIA didn't read: chart.png. When GAIA works on its own, it sends images to a model it can't place only if you choose that model in Settings › Models › Reading images.";
const LOCALES = ['de', 'es-419', 'pt-BR', 'ar'];

describe('images a run left out', () => {
    it("is worded as the backend's own sentences in English", () => {
        const python = readFileSync(resolve(__dirname, '../../../../../ui/unread_images.py'), 'utf8').replace(/"\s+f?"/g, '').replaceAll('{self._who}', '{provider}');
        const path = 'Settings › Models › Reading images';
        for (const key of ['unreadImages.toProvider', 'unreadImages.unplaced'] as const) expect(python).toContain(en.messages[key].replace('{path}', path));
        for (const said of [TO_PROVIDER, TO_AMD, UNPLACED]) expect(stripIsolates(localizeUnreadImages(translator('en'), said))).toBe(said);
    });

    it.each(LOCALES)('is said in %s, naming the images, the provider and the way to the setting', (code) => {
        const t = translator(code);
        const path = (['settings.title', 'settings.group.models', 'setup.job.vision'] as const).map((key) => t.bare(key).replace(/\u00AD/g, '')).join(' › ');
        const placed = stripIsolates(localizeUnreadImages(t, TO_PROVIDER));
        expect(placed).toContain('chart.png, scan.v2.pdf');
        expect(placed.match(/Fireworks AI/g)).toHaveLength(2);
        for (const said of [placed, stripIsolates(localizeUnreadImages(t, UNPLACED))]) {
            expect(said).toContain(path);
            expect(said).not.toContain('Reading images');
        }
        expect(stripIsolates(localizeUnreadImages(t, TO_AMD))).not.toContain('the AMD');
    });

    it('keeps the words around it, wherever a goal or a schedule quotes it', () => {
        const de = translator('de');
        expect(localizeUnreadImages(de, `It said: ${TO_PROVIDER} Next try at 9.`)).toBe(`It said: ${localizeUnreadImages(de, TO_PROVIDER)} Next try at 9.`);
        expect(localizeUnreadImages(de, 'All done.')).toBe('All done.');
    });

    it('comes apart from the answer it ends', () => {
        const de = translator('de');
        expect(splitUnreadImages(de, `All done.\n\n${UNPLACED}`)).toEqual({ body: 'All done.', note: localizeUnreadImages(de, UNPLACED) });
        expect(splitUnreadImages(de, UNPLACED)?.body).toBe('');
        expect(splitUnreadImages(de, `${UNPLACED} More.`)).toBeNull();
        expect(splitUnreadImages(de, 'All done.')).toBeNull();
    });
});
