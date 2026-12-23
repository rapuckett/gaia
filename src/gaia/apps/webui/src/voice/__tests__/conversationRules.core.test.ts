// Copyright(C) 2026 Advanced Micro Devices, Inc. All rights reserved.
// SPDX-License-Identifier: MIT

import { describe, expect, it } from 'vitest';
import { ar } from '../../i18n/locales/ar';
import { de } from '../../i18n/locales/de';
import { en } from '../../i18n/locales/en';
import { es419 } from '../../i18n/locales/es-419';
import { ptBR } from '../../i18n/locales/pt-BR';
import { isBackchannel, yesOrNo } from '../conversationRules.core';

describe('yesOrNo', () => {
    it('reads a yes, a no and neither', () => {
        expect(yesOrNo('yeah go ahead')).toBe(true);
        expect(yesOrNo('no, cancel that')).toBe(false);
        expect(yesOrNo('the weather')).toBeNull();
    });
});

describe("GAIA's own lines about an approval, heard back by the microphone", () => {
    const locales = { en, de, 'es-419': es419, 'pt-BR': ptBR, ar };
    const ASKING = ['voice.askYesNo', 'voice.yesOrNo', 'voice.needsYou', 'mobileApp.voice.answerAgain'] as const;
    const cases = Object.entries(locales).flatMap(([language, locale]) => [...ASKING, 'prompt.cutShort' as const].map((key) => [language, key, locale.messages[key]] as const));

    it.each(cases)('%s %s is no yes, whole or cut off at any word', (_, key, text) => {
        const words = text.split(/\s+/);
        expect(words.length).toBeGreaterThan(3);
        for (let end = 1; end <= words.length; end++) {
            // The line for a request that can only be denied tells the person what to do, so only its start is read.
            const starts = key === 'prompt.cutShort' ? [0] : Array.from({ length: end }, (_x, i) => i);
            for (const start of starts) {
                const heard = words.slice(start, end).join(' ');
                expect(yesOrNo(heard), heard).not.toBe(true);
            }
        }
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
