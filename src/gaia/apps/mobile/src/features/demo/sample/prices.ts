// Copyright(C) 2026 Advanced Micro Devices, Inc. All rights reserved.
// SPDX-License-Identifier: MIT

import type { CloudPriceList } from '@/api/client.types';

/** `PRICES_AS_OF` in src/gaia/llm/pricing.py; prices.test.ts fails when this list and GAIA's differ. */
const SOURCE = 'Fireworks AI list price, checked 2026-12-22';

/** Name, dollars per million tokens (new input, reused input, output) and why it is recommended, in the order a PC lists them. */
const RATES: readonly (readonly [string, number, number, number, string?])[] = [
    ['hy4-flash', 0.07, 0.003, 0.281, 'best quality, cheapest'],
    ['deepseek-v4p1-flash', 0.3, 0.006, 1.2, 'fastest'],
    ['glm-5p3-flash', 0.15, 0.03, 0.5, 'fast and low-cost'],
    ['glm-5p3', 1.4, 0.26, 4.4],
    ['kimi-k3', 3, 0.3, 15],
    ['minimax-m3', 0.3, 0.06, 1.2],
    ['nemotron-3-ultra-nvfp4', 0.6, 0.12, 2.4],
    ['qwen3p8-max', 2, 0.25, 6],
];

/** The real list prices, as a PC would show them before a provider is connected. */
export function cloudPrices(provider: string): CloudPriceList {
    if (provider !== 'fireworks') return { provider, models: [], source: null, note: null };
    return {
        provider,
        models: RATES.map(([name, input, cached, output, note], i) => ({
            model: `fireworks.${name}`,
            name,
            rank: note ? i + 1 : null,
            note: note ?? null,
            price: { input_per_million: input, cached_input_per_million: cached, output_per_million: output, source: SOURCE },
        })),
        source: SOURCE,
        note: null,
    };
}
