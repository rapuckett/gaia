// Copyright(C) 2026 Advanced Micro Devices, Inc. All rights reserved.
// SPDX-License-Identifier: MIT

import { keepTogether } from '../i18n/registry';
import { dateLocale, type Translate } from '../i18n/translator';

/** The name a provider's price line carries; the backend's own line is English. */
const PRICE_SOURCE_NAMES: Record<string, string> = { fireworks: 'Fireworks' };

/** "{name} list price", with the date the backend's line says it was checked, written for the interface language. */
export function priceSourceLine(source: string, provider: string, t: Translate): string {
    const name = PRICE_SOURCE_NAMES[provider] ?? provider;
    const checked = /checked (\d{4}-\d{2}-\d{2})/.exec(source)?.[1];
    const when = checked ? new Date(`${checked}T00:00:00Z`) : null;
    if (!when || isNaN(when.getTime())) return t('settings.price.source', { name });
    const date = new Intl.DateTimeFormat(dateLocale(t), { year: 'numeric', month: 'long', day: 'numeric', timeZone: 'UTC' }).format(when);
    return t('settings.price.sourceChecked', { name, date: keepTogether(date) });
}
