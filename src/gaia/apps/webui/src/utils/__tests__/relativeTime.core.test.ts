// Copyright(C) 2026 Advanced Micro Devices, Inc. All rights reserved.
// SPDX-License-Identifier: MIT

import { afterEach, beforeEach, describe, expect, it } from 'vitest';

import { translator } from '../../i18n/translator';
import { automationArgsPhrase } from '../automationSchedule.core';
import { shortAgo } from '../rowTime';

const NOW = Date.parse('2026-12-22T12:00:00Z');
const UNITS = { minute: 60_000, hour: 3_600_000, day: 86_400_000 };
const COUNTS = [1, 2, 3, 11, 100];

const spoken = () => ['en', 'ar', 'pt-BR', 'es-419', 'de'].flatMap((locale) => {
    const t = translator(locale);
    return COUNTS.flatMap((n) => [
        ...Object.values(UNITS).map((size) => shortAgo(new Date(NOW - n * size).toISOString(), NOW, t)),
        ...['m', 'h', 'd', 'w'].map((unit) => automationArgsPhrase({ every: '', at: `${n}${unit}`, days: '' }, t)),
    ]);
});

describe('relative times without Intl.RelativeTimeFormat, as on an iPhone', () => {
    const intl = Intl as unknown as Record<string, unknown>;
    const real = intl.RelativeTimeFormat;
    let withIntl: (string | null)[];
    beforeEach(() => {
        withIntl = spoken();
        delete intl.RelativeTimeFormat;
    });
    afterEach(() => {
        intl.RelativeTimeFormat = real;
    });

    it('reads as Intl words it, in every language', () => {
        expect(spoken()).toEqual(withIntl);
    });
});
