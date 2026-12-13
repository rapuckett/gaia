// Copyright(C) 2026 Advanced Micro Devices, Inc. All rights reserved.
// SPDX-License-Identifier: MIT

import { translator } from '@/i18n/useT';

import type { SpeechVoice } from './speechTypes';
import { namedVoices } from './usePhoneSpeech';

const t = translator('en');
const names: Record<string, string> = { 'en-US': 'English (US)', 'de-DE': 'German (Germany)' };
const languageOf = (tag: string) => names[tag] ?? tag;
const voice = (id: string, language: string): SpeechVoice => ({ id, name: id, language, quality: 'default' });

describe('namedVoices', () => {
    const voices = [voice('en-us-x-tpd-local', 'en-US'), voice('de-de-x-nfh-local', 'de-DE'), voice('en-us-x-iol-local', 'en-US'), voice('en-us-x-sfg-local', 'en-US')];

    it('numbers Android voices per language in id order, the same on every read', () => {
        const first = namedVoices(voices, 'android', languageOf, t).map((v) => [v.id, v.label, v.hint]);
        const again = namedVoices([...voices].reverse(), 'android', languageOf, t).map((v) => [v.id, v.label, v.hint]);
        expect(first).toEqual(again);
        expect(first).toEqual([
            ['de-de-x-nfh-local', 'German (Germany) voice 1', 'de-de-x-nfh-local'],
            ['en-us-x-iol-local', 'English (US) voice 1', 'en-us-x-iol-local'],
            ['en-us-x-sfg-local', 'English (US) voice 2', 'en-us-x-sfg-local'],
            ['en-us-x-tpd-local', 'English (US) voice 3', 'en-us-x-tpd-local'],
        ]);
    });

    it("keeps iOS voices' own names, with no hint", () => {
        const ios = namedVoices([{ id: 'com.apple.voice.premium.en-US.Ava', name: 'Ava', language: 'en-US', quality: 'premium' }], 'ios', languageOf, t);
        expect(ios[0]?.label).toBe('Ava');
        expect(ios[0]?.hint).toBeUndefined();
    });
});
