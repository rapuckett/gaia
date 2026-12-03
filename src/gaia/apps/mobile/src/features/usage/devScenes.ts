// Copyright(C) 2026 Advanced Micro Devices, Inc. All rights reserved.
// SPDX-License-Identifier: MIT

import type { RateCard, UsageModel, UsageReport, UsageTokens } from '@webui/types';

import { createFakeClient } from '@/api/fake';
import type { GaiaClient } from '@/api/client.types';
import { GaiaApiError } from '@/api/errors';

export interface UsageScene {
    /** What getUsage answers; an Error is thrown, and `pending` never answers. */
    usage: UsageReport | Error | 'pending';
}

const ZERO: UsageTokens = { answers: 0, tokens_in: 0, tokens_cached: 0, tokens_reuse_unknown: 0, tokens_out: 0, uncounted: 0 };

const CARDS: RateCard[] = [
    { model: 'example-cloud-small', input: 0.25, cached: 0.03, output: 1.25 },
    { model: 'example-cloud-large', input: 3, cached: 0.3, output: 15 },
];

const DAYS = 30;

/** Made-up numbers on a fixed calendar: no clock, no random, so a shot is the same every run. */
function dateAt(i: number): string {
    return new Date(Date.UTC(2026, 0, 1 + i)).toISOString().slice(0, 10);
}

function dayTokens(i: number, scale: number, unknownReuse: boolean): UsageTokens {
    const answers = scale === 0 ? 0 : 3 + ((i * 7) % 9);
    const tokensIn = answers * Math.round(scale * (900 + ((i * 313) % 700)));
    return {
        answers,
        tokens_in: tokensIn,
        tokens_cached: unknownReuse ? 0 : Math.round(tokensIn * 0.55),
        tokens_reuse_unknown: unknownReuse ? Math.round(tokensIn * 0.55) : 0,
        tokens_out: answers * Math.round(scale * (180 + ((i * 97) % 240))),
        uncounted: 0,
    };
}

const sum = (a: UsageTokens, b: UsageTokens): UsageTokens => ({
    answers: a.answers + b.answers,
    tokens_in: a.tokens_in + b.tokens_in,
    tokens_cached: a.tokens_cached + b.tokens_cached,
    tokens_reuse_unknown: a.tokens_reuse_unknown + b.tokens_reuse_unknown,
    tokens_out: a.tokens_out + b.tokens_out,
    uncounted: a.uncounted + b.uncounted,
});

function report({ local, cloud, unknownReuse = false, uncounted = 0 }: { local: number; cloud: number; unknownReuse?: boolean; uncounted?: number }): UsageReport {
    const by_day = Array.from({ length: DAYS }, (_, i) => ({ date: dateAt(i), local: dayTokens(i, local, unknownReuse), cloud: dayTokens(i + 3, cloud, false) }));
    const localTotal = { ...by_day.reduce((acc, d) => sum(acc, d.local), ZERO), uncounted };
    const cloudTotals = by_day.reduce((acc, d) => sum(acc, d.cloud), ZERO);
    const cloudUsd = (cloudTotals.tokens_in * 3 + cloudTotals.tokens_out * 15) / 1e6;
    const models: UsageModel[] = [];
    if (local > 0) {
        models.push({
            ...localTotal,
            model: 'Gemma-4-E4B-it-GGUF',
            local: true,
            place: null,
            tokens_per_second: 41.3,
            first_token_seconds: 0.9,
            usd: null,
            unpriced: 0,
            time: { answers: localTotal.answers, loading: 1.2, model: 6.4, tools: 2.1, other: 0.7 },
        });
    }
    if (cloud > 0) {
        models.push({
            ...cloudTotals,
            model: 'example-cloud-large',
            local: false,
            place: 'example',
            tokens_per_second: 78.9,
            first_token_seconds: 0.6,
            usd: cloudUsd,
            unpriced: 0,
            time: { answers: cloudTotals.answers, loading: 0, model: 4.8, tools: 1.4, other: 0.5 },
        });
    }
    const speed = Array.from({ length: DAYS }, (_, i) => ({
        date: dateAt(i),
        tokens_per_second: 38 + ((i * 5) % 9) - (i >= 22 && i <= 25 ? 9 : 0),
        answers: 4,
        slower: i >= 22 && i <= 25,
    }));
    return {
        days: DAYS,
        since: dateAt(0),
        by_day,
        totals: { local: localTotal, cloud: { ...cloudTotals, usd: cloudUsd, unpriced: 0 } },
        models,
        speed_by_day: local > 0 ? [{ model: 'Gemma-4-E4B-it-GGUF', prompt_band: 'short', days: speed }] : [],
        rate_cards: CARDS,
        price_source: 'Prices from example.invalid/pricing',
    };
}

const EMPTY: UsageReport = {
    ...report({ local: 0, cloud: 0 }),
    by_day: Array.from({ length: DAYS }, (_, i) => ({ date: dateAt(i), local: ZERO, cloud: ZERO })),
    totals: { local: ZERO, cloud: { ...ZERO, usd: 0, unpriced: 0 } },
    models: [],
};

// An answer that counted no tokens: the chart has data days but every bar is zero.
const NO_TOKENS: UsageReport = {
    ...EMPTY,
    by_day: EMPTY.by_day.map((d, i) => (i === DAYS - 1 ? { ...d, local: { ...ZERO, answers: 1 } } : d)),
    totals: { ...EMPTY.totals, local: { ...ZERO, answers: 1 } },
};

export const USAGE_SCENES: Record<string, UsageScene> = {
    data: { usage: report({ local: 1, cloud: 0 }) },
    empty: { usage: EMPTY },
    error: { usage: new GaiaApiError(503, 'Usage is unavailable (example reason from the PC).') },
    loading: { usage: 'pending' },
    'no-tokens': { usage: NO_TOKENS },
    mix: { usage: report({ local: 1, cloud: 0.4 }) },
    'reuse-unknown': { usage: report({ local: 1, cloud: 0.4, unknownReuse: true, uncounted: 3 }) },
};

export function usageSceneClient(scene: UsageScene): GaiaClient {
    const client = createFakeClient(scene.usage === 'pending' ? {} : { usage: scene.usage });
    if (scene.usage !== 'pending') return client;
    return { ...client, getUsage: () => new Promise(() => undefined) };
}
