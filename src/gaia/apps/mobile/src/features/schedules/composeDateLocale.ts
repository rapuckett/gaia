// Copyright(C) 2026 Advanced Micro Devices, Inc. All rights reserved.
// SPDX-License-Identifier: MIT

import { DEFAULT_LOCALE } from '@webui/i18n/registry';
import { dateLocale, translator, type Translate } from '@webui/i18n/translator';

/** The locale for dates in one half of a composed line; the English half of a bracketed line is English, not the phone's region. */
export function composeDateLocale(code: string, ui: Translate): string | undefined {
    return code === DEFAULT_LOCALE && ui.locale !== DEFAULT_LOCALE ? DEFAULT_LOCALE : dateLocale(translator(code));
}
