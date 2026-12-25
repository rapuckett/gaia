// Copyright(C) 2026 Advanced Micro Devices, Inc. All rights reserved.
// SPDX-License-Identifier: MIT

import { translate, type MessageKey } from '@webui/i18n/registry';

import { HYPHENATED } from './rowTitles';
import { SECTION_ORDER, SETTINGS_SECTIONS } from './sections';

const rows = Object.entries(HYPHENATED).flatMap(([locale, names]) => Object.entries(names).map(([key, drawn]) => [locale, key as MessageKey, drawn] as const));

it.each(rows)('%s %s is the catalog name with soft hyphens in it', (locale, key, drawn) => {
    expect(drawn).toContain('\u00AD');
    expect(drawn.replace(/\u00AD/g, '')).toBe(translate(locale, key));
    expect(SECTION_ORDER.map((id) => SETTINGS_SECTIONS[id].titleKey)).toContain(key);
});
