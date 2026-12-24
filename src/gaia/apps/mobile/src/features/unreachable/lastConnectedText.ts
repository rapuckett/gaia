// Copyright(C) 2026 Advanced Micro Devices, Inc. All rights reserved.
// SPDX-License-Identifier: MIT

// The time is spelled out from the catalogs' plural strings: Hermes has no Intl.RelativeTimeFormat.

import { pluralCategory } from '@/i18n/plural';
import { timeWords } from '@/i18n/useT';
import type { MessageKey } from '@webui/i18n/registry';
import { translator, type Translate } from '@webui/i18n/translator';
import { formatRelativeDate } from '@webui/utils/memoryFormat.core';

/** "Last connected 5 minutes ago"; from 30 days on, the date. */
export function lastConnectedText(t: Translate, iso: string, now: number = Date.now()): string {
    return t.compose((say, code) => {
        const line = (time: string) => say('mobileApp.unreachable.lastConnected', { time });
        const minutes = Math.floor((now - new Date(iso).getTime()) / 60_000);
        // Also a clock that runs ahead, which puts the time in the future.
        if (minutes < 1) return line(say('time.justNow'));
        const days = Math.floor(minutes / 1440);
        if (days >= 30) return line(formatRelativeDate(iso, timeWords(translator(code))));
        const [unit, n] = days >= 1 ? ['day', days] : minutes >= 60 ? ['hour', Math.floor(minutes / 60)] : ['minute', minutes];
        return say(`mobileApp.unreachable.lastConnected.${unit}.${pluralCategory(code, n as number)}` as MessageKey, { n });
    });
}
