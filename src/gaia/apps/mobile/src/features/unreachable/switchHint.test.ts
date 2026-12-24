// Copyright(C) 2026 Advanced Micro Devices, Inc. All rights reserved.
// SPDX-License-Identifier: MIT

import { ar } from '@webui/i18n/locales/ar';
import { de } from '@webui/i18n/locales/de';
import { en } from '@webui/i18n/locales/en';
import { es419 } from '@webui/i18n/locales/es-419';
import { ptBR } from '@webui/i18n/locales/pt-BR';

// The switch names are filled in from the settings keys, so renaming a switch can't leave the hint behind.
describe.each([en, de, es419, ptBR, ar])('the switch hint in $meta.code', (locale) => {
    const messages = locale.messages as Record<string, string>;

    it('quotes both switches through placeholders, never by a copy of their names', () => {
        const hint = messages['mobileApp.unreachable.switchHint']!;
        expect(hint.match(/\{\w+\}/g)?.sort()).toEqual(['{connect}', '{enable}']);
        for (const key of ['settings.devices.enable', 'settings.devices.connect']) {
            expect(messages[key]).toBeTruthy();
            expect(hint).not.toContain(messages[key]!);
        }
    });
});
