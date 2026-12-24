// Copyright(C) 2026 Advanced Micro Devices, Inc. All rights reserved.
// SPDX-License-Identifier: MIT

// The time is spelled out from the catalogs' plural strings: Hermes has no Intl.RelativeTimeFormat.

import { pluralCategory } from '@/i18n/plural';
import { timeWords } from '@/i18n/useT';
import type { MessageKey, Say } from '@webui/i18n/registry';
import { translator, type Translate } from '@webui/i18n/translator';
import { formatRelativeDate } from '@webui/utils/memoryFormat.core';

type Age = { kind: 'now' } | { kind: 'date' } | { kind: 'span'; unit: 'minute' | 'hour' | 'day'; n: number };

function age(at: number, now: number): Age {
    const minutes = Math.floor((now - at) / 60_000);
    // Also a clock that runs ahead, which puts the time in the future.
    if (minutes < 1) return { kind: 'now' };
    const days = Math.floor(minutes / 1440);
    if (days >= 30) return { kind: 'date' };
    if (days >= 1) return { kind: 'span', unit: 'day', n: days };
    return minutes >= 60 ? { kind: 'span', unit: 'hour', n: Math.floor(minutes / 60) } : { kind: 'span', unit: 'minute', n: minutes };
}

const dateText = (at: number, code: string) => formatRelativeDate(new Date(at).toISOString(), timeWords(translator(code)));

/** "5 minutes ago", for a line that puts it after a colon or "as of". */
export function agoPhrase(say: Say, code: string, at: number, now: number): string {
    const a = age(at, now);
    if (a.kind === 'now') return say('time.justNow');
    if (a.kind === 'date') return dateText(at, code);
    return say(`mobileApp.unreachable.ago.${a.unit}.${pluralCategory(code, a.n)}` as MessageKey, { n: a.n });
}

/** "Last connected 5 minutes ago"; from 30 days on, the date. */
export function lastConnectedText(t: Translate, iso: string, now: number = Date.now()): string {
    const at = new Date(iso).getTime();
    return t.compose((say, code) => {
        const a = age(at, now);
        if (a.kind !== 'span') return say('mobileApp.unreachable.lastConnected', { time: agoPhrase(say, code, at, now) });
        return say(`mobileApp.unreachable.lastConnected.${a.unit}.${pluralCategory(code, a.n)}` as MessageKey, { n: a.n });
    });
}
