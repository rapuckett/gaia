// Copyright(C) 2026 Advanced Micro Devices, Inc. All rights reserved.
// SPDX-License-Identifier: MIT

import { LOCALES } from '@webui/i18n/registry';

// The phone quotes the PC's own labels; a renamed switch or button must not leave the steps behind.
describe('pairing steps', () => {
    it.each(LOCALES.map((locale) => [locale.meta.code, locale.messages as Readonly<Record<string, string | undefined>>] as const))(
        'quote what the PC shows (%s)',
        (_code, messages) => {
            const say = (key: string): string => {
                const text = messages[key];
                if (!text) throw new Error(`no message ${key}`);
                return text;
            };
            for (const key of ['settings.devices.enable', 'settings.devices.pair']) expect(say('mobileApp.pairing.how.step2')).toContain(say(key));
            for (const key of ['settings.devices.enable', 'settings.devices.connect', 'settings.section.devices']) expect(say('mobileApp.pairing.off.body')).toContain(say(key));
            expect(say('mobileApp.pairing.how.older')).toContain(say('settings.section.devices'));
            expect(say('mobileApp.pairing.how.step1')).toContain(say('settings.section.devices'));
        },
    );
});
