// Copyright(C) 2026 Advanced Micro Devices, Inc. All rights reserved.
// SPDX-License-Identifier: MIT

import { describe, expect, it } from 'vitest';
import type { HarnessView } from '../types';
import { overridesFor, partReasons, toldParts } from './harnessParts.core';

const off = { memory: false, document_search: false, image_reading: false, web: true, skills: false, pictures: false, media: false, email: false, helpers: false, full_model_server: false };
const view = {
    auto: true, chat_model: 'Gemma 4', overrides: {}, base: off, parts: off, model_off: [], unreliable: {},
    part_ids: Object.keys(off),
} as unknown as HarnessView;

describe('overridesFor', () => {
    it('diffs against the base, not the parts', () => {
        expect(overridesFor(view, { ...off, media: true, web: false })).toEqual({ media: true, web: false });
        expect(overridesFor({ ...view, parts: { ...off, media: true } }, { ...off, media: true })).toEqual({});
    });
});

describe('partReasons', () => {
    const cases = [
        { name: 'on and reliable', v: { ...view, parts: { ...off, web: true } }, part: 'web', keys: [] },
        { name: 'on but failed', v: { ...view, unreliable: { web: 'failed_tests' } }, part: 'web', keys: ['features.unreliable', 'features.unreliable.failed_tests'] },
        { name: 'off by the model', v: { ...view, model_off: ['pictures'], unreliable: { pictures: 'not_tested' } }, part: 'pictures', keys: ['features.notOffered.all', 'features.unreliable.not_tested'] },
        { name: 'off for memory', v: view, part: 'media', keys: ['features.offForMemory'] },
        { name: 'off by the user', v: { ...view, overrides: { media: false } }, part: 'media', keys: [] },
        { name: 'off in a chosen mode', v: { ...view, auto: false }, part: 'media', keys: [] },
    ] as const;
    it.each(cases)('$name', ({ v, part, keys }) => {
        expect(partReasons(v as unknown as HarnessView, part).map((r) => r.key)).toEqual(keys);
    });
});

describe('toldParts', () => {
    it('leaves out the model server', () => {
        expect(toldParts({ turned_on: ['memory', 'full_model_server'], turned_off: ['email'] })).toEqual({ on: ['memory'], off: ['email'] });
        expect(toldParts(null)).toEqual({ on: [], off: [] });
    });
});
