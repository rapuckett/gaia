// Copyright(C) 2026 Advanced Micro Devices, Inc. All rights reserved.
// SPDX-License-Identifier: MIT

import { tEn, translator } from '@webui/i18n/translator';

import { composeDateLocale } from './composeDateLocale';

describe('composeDateLocale', () => {
    it('writes the English half of an Arabic line in English, not the phone region', () => {
        expect(composeDateLocale('en', translator('ar'))).toBe('en');
        expect(composeDateLocale('ar', translator('ar'))).toBe('ar-u-nu-latn');
        expect(composeDateLocale('en', tEn)).toBeUndefined();
    });
});
