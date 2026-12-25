// Copyright(C) 2026 Advanced Micro Devices, Inc. All rights reserved.
// SPDX-License-Identifier: MIT

/** "5 min. ago" and "in 2 hours" from the catalogs, for Hermes on iOS, which has no Intl.RelativeTimeFormat. */

import type { MessageKey } from '../i18n/registry';
import type { Translate } from '../i18n/translator';
import { pluralCategory } from './plural.core';

export type AgoUnit = 'minute' | 'hour' | 'day';
export type InUnit = AgoUnit | 'week';

const spelled = (t: Translate, base: `time.ago.${AgoUnit}` | `time.in.${InUnit}`, n: number) =>
    t.bare(`${base}.${pluralCategory(t.locale, n)}` as MessageKey, { n });

/** Worded like Intl's short style. */
export const spelledAgo = (t: Translate, unit: AgoUnit, n: number) => spelled(t, `time.ago.${unit}`, n);

/** Worded like Intl's long style. */
export const spelledIn = (t: Translate, unit: InUnit, n: number) => spelled(t, `time.in.${unit}`, n);
