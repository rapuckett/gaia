// Copyright(C) 2026 Advanced Micro Devices, Inc. All rights reserved.
// SPDX-License-Identifier: MIT

import type { MessageKey } from '@webui/i18n/registry';

/** Page names too long for a 320 pt row at the largest text, with soft hyphens where they may break. Only for drawing: search and speech use the catalog's name. */
export const HYPHENATED: Readonly<Record<string, Partial<Record<MessageKey, string>>>> = {
    de: {
        'settings.section.mode': 'Aus\u00ADfüh\u00ADrungs\u00ADmo\u00ADdus',
        'settings.section.automations': 'Au\u00ADto\u00ADma\u00ADti\u00ADsie\u00ADrun\u00ADgen',
        'settings.section.notifications': 'Be\u00ADnach\u00ADrich\u00ADti\u00ADgun\u00ADgen',
        'settings.section.permissions': 'Be\u00ADrech\u00ADti\u00ADgun\u00ADgen',
    },
};

/** `name` as a row draws it. */
export const drawnTitle = (locale: string, key: MessageKey, name: string): string => HYPHENATED[locale]?.[key] ?? name;
