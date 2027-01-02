// Copyright(C) 2026 Advanced Micro Devices, Inc. All rights reserved.
// SPDX-License-Identifier: MIT

import { translate } from '@webui/i18n/registry';

import { drawnForms, keepInLine } from './catalogForms';
import { fitBreaks, markName, wordWidth } from './fitBreaks';
import { englishBreaks, germanBreaks } from './wordBreaks';

const BODY = { size: 16 * 3.1, heavy: false };
const SHY = '\u00AD';

describe('keepInLine', () => {
    it('marks nothing when given no names, or only empty ones', () => {
        keepInLine('Read nothing here', []);
        keepInLine('Read nothing there', ['']);
        expect(drawnForms('Read nothing here')).toBeUndefined();
        expect(drawnForms('Read nothing there')).toBeUndefined();
    });

    it('ignores an empty name beside a real one', () => {
        keepInLine('Read a-b.txt', ['', 'a-b.txt']);
        expect(drawnForms('Read a-b.txt')?.glued).toBe(`Read ${markName('\u2066a-b.txt\u2069')}`);
    });
});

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

describe('a model’s or a provider’s name', () => {
    const font = { size: 20, heavy: false };
    const line = `Send to ${markName('Fireworks AI')}? It runs ${markName('glm-5p2')}.`;

    it('moves to the next line whole when it fits one, with its punctuation', () => {
        expect(fitBreaks(line, 2000, font, font)).toBe('Send to Fireworks\u00A0AI? It runs glm\u20115p2.');
    });

    it('breaks at its own space and hyphen when it is wider than the line', () => {
        expect(fitBreaks(line, 40, font, font)).toBe('Send to Fireworks AI? It runs glm-5p2.');
        const room = wordWidth('Fireworks AI', font) + 1;
        expect(fitBreaks(markName('Fireworks AI'), room, font, font)).toBe('Fireworks\u00A0AI');
        expect(fitBreaks(`${markName('Fireworks AI')}?`, room, font, font)).toBe('Fireworks AI?');
    });
});
