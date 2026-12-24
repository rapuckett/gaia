// Copyright(C) 2026 Advanced Micro Devices, Inc. All rights reserved.
// SPDX-License-Identifier: MIT

import { describe, expect, it } from 'vitest';
import { ar } from '../../i18n/locales/ar';
import { de } from '../../i18n/locales/de';
import { en } from '../../i18n/locales/en';
import { es419 } from '../../i18n/locales/es-419';
import { ptBR } from '../../i18n/locales/pt-BR';
import { ANSWER_WORDS, isBackchannel, yesOrNo } from '../conversationRules.core';

describe('yesOrNo', () => {
    it('reads a yes, a no and neither', () => {
        expect(yesOrNo('yeah go ahead')).toBe(true);
        expect(yesOrNo('no, cancel that')).toBe(false);
        expect(yesOrNo('the weather')).toBeNull();
    });
});

describe('a yes is the whole answer', () => {
    it.each(['yes', 'Yes.', 'yes please', 'please, go ahead', 'ok go ahead', 'GAIA, yes', 'um, okay, thanks', 'sure, do it', 'approve it', 'O.K.', 'Sure thing!', 'of course', 'alright', 'all right, thanks'])('%s', (text) => {
        expect(yesOrNo(text)).toBe(true);
    });
    it.each([
        'show me that first please', 'please', 'thanks', 'GAIA', 'ok wait', 'okay, hold on', 'yes but not that folder', 'not yet', 'ok not yet', 'sure, what does it do?', 'is that okay',
        'yes to the first one', 'don\u2019t allow it', 'okay 2', '', 'of course not', 'sure thing, but which folder?', 'the right one',
    ])('not %s', (text) => {
        expect(yesOrNo(text)).not.toBe(true);
    });
    it('and a no is still heard inside a longer answer', () => {
        expect(yesOrNo('yes, no, stop')).toBe(false);
        expect(yesOrNo('okay, never mind')).toBe(false);
    });
});

describe("GAIA's own lines about an approval, heard back by the microphone", () => {
    const locales = { en, de, 'es-419': es419, 'pt-BR': ptBR, ar };
    const SPOKEN = ['voice.askYesNo', 'voice.yesOrNo', 'voice.needsYou', 'mobileApp.voice.answerAgain', 'mobileApp.voice.answerOnScreen', 'mobileApp.voice.tooLong', 'mobileApp.voice.notYet'] as const;
    /** Lowercase words with one space around each, without punctuation or Arabic vowel marks. */
    const plain = (text: string) => ` ${text.normalize('NFC').replace(/[\u064B-\u0652]/g, '').toLowerCase().replace(/[^\p{L}\p{N}]+/gu, ' ').trim()} `;
    const cases = Object.entries(locales).flatMap(([language, locale]) => SPOKEN.map((key) => [language, key, locale.messages[key]] as const));

    it.each(cases)('%s %s is no answer, whole or cut at any word', (_language, _key, text) => {
        const words = text.split(/\s+/);
        expect(words.length).toBeGreaterThan(3);
        for (let end = 1; end <= words.length; end++) {
            for (let start = 0; start < end; start++) {
                const heard = words.slice(start, end).join(' ');
                expect(yesOrNo(heard), heard).toBeNull();
            }
        }
    });

    it.each(cases)('%s %s has no yes or no of its own language in it', (language, _key, text) => {
        const { yes, no } = ANSWER_WORDS[language as keyof typeof ANSWER_WORDS];
        expect([...yes, ...no].filter((word) => plain(text).includes(plain(word)))).toEqual([]);
    });
});

describe('isBackchannel', () => {
    it('treats short acknowledgments as backchannels', () => {
        expect(isBackchannel('mhm')).toBe(true);
        expect(isBackchannel('yeah ok')).toBe(true);
        expect(isBackchannel('got it')).toBe(true);
    });
    it('never treats a floor word or a long phrase as one', () => {
        expect(isBackchannel('yeah wait')).toBe(false);
        expect(isBackchannel('yeah ok sure right')).toBe(false);
        expect(isBackchannel('')).toBe(false);
    });
});
