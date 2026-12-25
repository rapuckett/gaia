// Copyright(C) 2026 Advanced Micro Devices, Inc. All rights reserved.
// SPDX-License-Identifier: MIT

import type { GaiaClient, Message, UsageReport } from '@/api/client.types';

const MODEL = 'Qwen4-35B-A3B-GGUF';
/** Made-up figures for one answer. The words it wrote are the sample chats' own. */
const READ = 4_200;
const REUSED = 3_100;
const CHARS_PER_TOKEN = 4;
const TOKENS_PER_SECOND = 40;
const FIRST_TOKEN_SECONDS = 0.8;
const TOOL_SECONDS = 0.6;
const OTHER_SECONDS = 0.3;

type Tokens = UsageReport['by_day'][number]['local'];

const NONE: Tokens = { answers: 0, tokens_in: 0, tokens_cached: 0, tokens_reuse_unknown: 0, tokens_out: 0, uncounted: 0 };

/** The phone's own day, as the sample chats' times are. */
export function dayOf(at: Date): string {
    return [at.getFullYear(), String(at.getMonth() + 1).padStart(2, '0'), String(at.getDate()).padStart(2, '0')].join('-');
}

export function dayAgo(days: number): string {
    const day = new Date();
    day.setDate(day.getDate() - days);
    return dayOf(day);
}

function tokensOf(answers: readonly Message[]): Tokens {
    return {
        ...NONE,
        answers: answers.length,
        tokens_in: answers.length * READ,
        tokens_cached: answers.length * REUSED,
        tokens_out: answers.reduce((sum, m) => sum + Math.ceil(m.content.length / CHARS_PER_TOKEN), 0),
    };
}

/** The usage of the chats in the demo, all of it on the sample PC, so none of it cost anything. */
export class DemoUsage {
    private readonly cleared = new Set<Message['id']>();

    constructor(private readonly answers: () => Message[]) {}

    private counted(): Message[] {
        return this.answers().filter((m) => !this.cleared.has(m.id));
    }

    private report(days: number): UsageReport {
        const dates = Array.from({ length: days }, (_, i) => dayAgo(days - 1 - i));
        const answers = this.counted().filter((m) => dates.includes(dayOf(new Date(m.created_at))));
        const byDay = dates.map((date) => ({ date, local: tokensOf(answers.filter((m) => dayOf(new Date(m.created_at)) === date)), cloud: NONE }));
        const local = tokensOf(answers);
        const some = answers.length > 0;
        return {
            days,
            since: dates[0]!,
            by_day: byDay,
            totals: { local, cloud: { ...NONE, usd: 0, unpriced: 0 } },
            models: some
                ? [{
                    ...local, model: MODEL, local: true, place: null, tokens_per_second: TOKENS_PER_SECOND, first_token_seconds: FIRST_TOKEN_SECONDS, usd: null, unpriced: 0,
                    time: { answers: local.answers, loading: 0, model: FIRST_TOKEN_SECONDS + local.tokens_out / local.answers / TOKENS_PER_SECOND, tools: TOOL_SECONDS, other: OTHER_SECONDS },
                }]
                : [],
            speed_by_day: some
                ? [{
                    model: MODEL, prompt_band: 'medium',
                    days: byDay.filter((d) => d.local.answers > 0).map((d) => ({ date: d.date, tokens_per_second: TOKENS_PER_SECOND, answers: d.local.answers, slower: false })),
                }]
                : [],
            rate_cards: [],
            price_source: '',
        };
    }

    methods() {
        return {
            getUsage: async (days) => this.report(days),
            clearUsage: async () => {
                const gone = this.counted();
                for (const m of gone) this.cleared.add(m.id);
                return { cleared: gone.length };
            },
        } satisfies Partial<GaiaClient>;
    }
}
