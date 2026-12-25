// Copyright(C) 2026 Advanced Micro Devices, Inc. All rights reserved.
// SPDX-License-Identifier: MIT

import { readFileSync } from 'node:fs';
import { join } from 'node:path';

import { cloudPrices } from './prices';

const llm = join(__dirname, '../../../../../../llm');
const read = (file: string) => readFileSync(join(llm, file), 'utf-8');

describe("the demo's cloud prices", () => {
    it("are GAIA's own list prices, every one it offers, with the day they were checked", () => {
        const pricing = read('pricing.py');
        const table = /^RATES:[^=]*= \{\n([\s\S]*?)^\}/m.exec(pricing)![1]!;
        const retired = read('retired_models.py');
        const gone = new Set([
            ...[...retired.matchAll(/^ {4}"fireworks\.([^"]+)":/gm)].map(([, name]) => name),
            ...[.../WITHDRAWN_FIREWORKS_MODELS = frozenset\(\s*\{([^}]*)\}/.exec(retired)![1]!.matchAll(/"([^"]+)"/g)].map(([, name]) => name),
        ]);
        const ranked = read('recommended_models.py');
        const cards = [...table.matchAll(/^ {4}"([^"]+)": \(([\d.]+), ([\d.]+), ([\d.]+)\)/gm)]
            // As offered_models() in fireworks_known_models.py: not retired or withdrawn, and a dated snapshot only when recommended.
            .filter(([, name]) => !gone.has(name!) && (ranked.includes(`"fireworks.${name}"`) || !/-\d{4}$/.test(name!)))
            .map(([, name, ...rates]) => [name, ...rates.map(Number)]);
        expect(cards.length).toBeGreaterThan(3);
        const { models, source } = cloudPrices('fireworks');
        const shown = models.map((m) => [m.name, m.price!.input_per_million, m.price!.cached_input_per_million, m.price!.output_per_million]);
        const byName = (a: unknown[], b: unknown[]) => String(a[0]).localeCompare(String(b[0]));
        expect([...shown].sort(byName)).toEqual([...cards].sort(byName));
        expect(source).toBe(`Fireworks AI list price, checked ${/^PRICES_AS_OF = "([^"]+)"/m.exec(pricing)![1]}`);
    });

    it('recommend what GAIA recommends, in its order', () => {
        const recommended = [...read('recommended_models.py').matchAll(/Recommendation\(\s*"([^"]+)",\s*"([^"]+)"/g)].map(([, id, note]) => [id, note]);
        expect(recommended.length).toBeGreaterThan(0);
        expect(cloudPrices('fireworks').models.filter((m) => m.rank).map((m) => [m.model, m.note])).toEqual(recommended);
    });

    it('has none for a provider GAIA has no prices for', () => {
        expect(cloudPrices('amd').models).toEqual([]);
    });
});
