// Copyright(C) 2026 Advanced Micro Devices, Inc. All rights reserved.
// SPDX-License-Identifier: MIT

import { translate } from '@webui/i18n/registry';

import { fitBreaks, wordWidth } from './fitBreaks';
import { englishBreaks, germanBreaks } from './wordBreaks';

const BODY = { size: 16 * 3.1, heavy: false };
const SHY = '\u00AD';

describe('fitBreaks', () => {
    it('breaks only a word that does not fit a line by itself', () => {
        const line = englishBreaks('GAIA remembers your preferences');
        expect(fitBreaks(line, 400, BODY, BODY)).toBe('GAIA remembers your preferences');
        expect(fitBreaks(line, 260, BODY, BODY)).toBe(`GAIA re${SHY}mem${SHY}bers your pref${SHY}er${SHY}ences`);
    });

    it('counts the punctuation that moves with a word', () => {
        const bare = wordWidth('Gedächtnis', BODY);
        const line = `${germanBreaks('Gedächtnis')}, Dokumente`;
        expect(fitBreaks(line, bare + 4, BODY, BODY)).toBe(line);
        expect(fitBreaks(germanBreaks('Gedächtnis'), bare + 4, BODY, BODY)).toBe('Gedächtnis');
    });

    it('sizes each side of a hyphen by itself, as a line may end there', () => {
        const line = germanBreaks('Modellserver-Einstellungen');
        expect(fitBreaks(line, Math.max(wordWidth('Einstellungen', BODY), wordWidth('Modellserver-', BODY)) + 2, BODY, BODY)).toBe('Modellserver-Einstellungen');
    });

    it('sizes an English gloss in its own smaller size', () => {
        const line = englishBreaks(translate('ar', 'sidebar.notifications'));
        const gloss = { size: BODY.size * 0.8, heavy: false };
        const room = wordWidth('(Notifications)', gloss) + 8;
        expect(wordWidth('(Notifications)', BODY)).toBeGreaterThan(room);
        expect(fitBreaks(line, room, BODY, gloss).includes(`fi${SHY}ca`)).toBe(false);
    });
});
