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

const TO_PROVIDER = "Images GAIA didn't read: chart.png, scan.v2.pdf. They would have gone to Fireworks AI. When GAIA works on its own, it sends images there only if you chose that model in Settings, under Reading images.";
const UNPLACED = "Images GAIA didn't read: chart.png. GAIA can't tell where the model that reads images runs. When GAIA works on its own, it sends images to that model only if you chose it in Settings, under Reading images.";
const LOCALES = ['de', 'es-419', 'pt-BR', 'ar'];

describe('images a run left out', () => {
    it("is worded as the backend's own sentences in English", () => {
        const python = readFileSync(resolve(__dirname, '../../../../../ui/unread_images.py'), 'utf8').replace(/"\s+f?"/g, '').replace('{self._who}', '{provider}');
        for (const key of ['unreadImages.toProvider', 'unreadImages.unplaced'] as const) expect(python).toContain(en.messages[key]);
        for (const said of [TO_PROVIDER, UNPLACED]) expect(stripIsolates(localizeUnreadImages(translator('en'), said))).toBe(said);
    });

    it.each(LOCALES)('is said in %s, naming the images, the provider and the setting', (code) => {
        const t = translator(code);
        const placed = stripIsolates(localizeUnreadImages(t, TO_PROVIDER));
        expect(placed).toContain('chart.png, scan.v2.pdf');
        expect(placed).toContain('Fireworks AI');
        for (const said of [placed, stripIsolates(localizeUnreadImages(t, UNPLACED))]) {
            expect(said).toContain(t('setup.job.vision'));
            expect(said).not.toContain('Reading images');
        }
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
