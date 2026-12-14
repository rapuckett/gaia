// Copyright(C) 2026 Advanced Micro Devices, Inc. All rights reserved.
// SPDX-License-Identifier: MIT

import { translator } from '@/i18n/useT';

import { speechMessage } from './speechMessage';
import type { Availability } from './speechTypes';
import { pickLanguage, quickLanguage } from './voicePrefs';

const t = translator('en');

const CASES: [string, Availability, string, string][] = [
    ['language_not_on_device', { ok: false, reason: 'language_not_on_device', language: 'ar-SA' }, 'mobileApp.voice.missing.title', 'mobileApp.voice.missing'],
    ['os_too_old', { ok: false, reason: 'os_too_old', minimum: 'Android 12' }, 'mobileApp.voice.oldOs.title', 'mobileApp.voice.oldOs.body'],
    ['no_permission', { ok: false, reason: 'no_permission', which: 'speech' }, 'mobileApp.voice.noPermission.title', 'mobileApp.voice.noPermission.body'],
    ['restricted', { ok: false, reason: 'restricted' }, 'mobileApp.voice.restricted.title', 'mobileApp.voice.restricted.body'],
    ['no_offline_voice', { ok: false, reason: 'no_offline_voice', language: 'de-DE' }, 'mobileApp.voice.noVoice.title', 'mobileApp.voice.noVoice'],
];

describe('speechMessage', () => {
    it('says nothing when the phone can do it', () => {
        expect(speechMessage({ ok: true }, 'dictation', 'ios')).toBeNull();
    });

    it.each(CASES)('%s has its own title and body, per platform where the fix differs', (_reason, availability, title, body) => {
        for (const os of ['ios', 'android'] as const) {
            const message = speechMessage(availability, 'dictation', os)!;
            expect(message.title).toBe(title);
            expect(message.body.startsWith(body)).toBe(true);
            if (body === 'mobileApp.voice.missing' || body === 'mobileApp.voice.noVoice') expect(message.body).toBe(`${body}.${os}`);
            if (body === 'mobileApp.voice.restricted.body') expect(message.body).toBe(os === 'android' ? `${body}.android` : body);
        }
    });

    it.each(CASES)('%s: dictation closes, voice mode offers Voice settings and Close; only a permission adds Open Settings', (reason, availability) => {
        const settings = reason === 'no_permission' ? ['openSettings'] : [];
        expect(speechMessage(availability, 'dictation', 'ios')!.actions).toEqual([...settings, 'dismiss']);
        expect(speechMessage(availability, 'voiceMode', 'ios')!.actions).toEqual([...settings, 'voiceSettings', 'close']);
    });

    it('carries the language to name in the text', () => {
        expect(speechMessage({ ok: false, reason: 'language_not_on_device', language: 'ar-SA' }, 'voiceMode', 'ios')!.language).toBe('ar-SA');
        expect(speechMessage({ ok: false, reason: 'no_permission', which: 'microphone' }, 'voiceMode', 'ios')!.language).toBeUndefined();
    });

    it('names no iOS-only place in the Android words', () => {
        for (const [, availability] of CASES) {
            const message = speechMessage(availability, 'voiceMode', 'android')!;
            expect(t(message.body, { language: 'Arabic' })).not.toMatch(/Screen Time|Dictation Languages|Spoken Content/);
        }
    });

    it('never mentions the PC or a server', () => {
        for (const [, availability] of CASES) {
            for (const os of ['ios', 'android'] as const) {
                const message = speechMessage(availability, 'voiceMode', os)!;
                const text = `${t(message.title, { language: 'Arabic' })} ${t(message.body, { language: 'Arabic' })}`;
                expect(text).not.toMatch(/\bPC\b|server|cloud/i);
            }
        }
    });
});

describe('pickLanguage', () => {
    const tags = ['en-US', 'es-MX', 'ar-SA'];
    it('keeps the saved choice, even one the phone no longer lists', () => {
        expect(pickLanguage('de-DE', 'en', 'en', tags)).toBe('de-DE');
    });
    it("defaults to the app's language, then the phone's, then the first", () => {
        expect(pickLanguage(null, 'ar', 'es', tags)).toBe('ar-SA');
        expect(pickLanguage(null, 'pt-BR', 'es', tags)).toBe('es-MX');
        expect(pickLanguage(null, 'pt-BR', 'de', tags)).toBe('en-US');
        expect(pickLanguage(null, 'en', 'en', [])).toBeNull();
    });
    it("takes the app's language in the phone's own region, not the first region alphabetically", () => {
        const english = ['en-AE', 'en-AU', 'en-GB', 'en-US'];
        expect(pickLanguage(null, 'en', 'en-US', english)).toBe('en-US');
        expect(pickLanguage(null, 'en', 'de-DE', english)).toBe('en-AE');
    });
});

describe('quickLanguage', () => {
    it("is the saved choice, or the phone's own tag when the app speaks its language; else only the full list can tell", () => {
        expect(quickLanguage('de-DE', 'en', 'en-US')).toBe('de-DE');
        expect(quickLanguage(null, 'en', 'en-GB')).toBe('en-GB');
        expect(quickLanguage(null, 'en', 'de-DE')).toBeNull();
        expect(quickLanguage(null, 'en', 'en')).toBeNull();
        expect(quickLanguage(null, 'en', '')).toBeNull();
    });
});
