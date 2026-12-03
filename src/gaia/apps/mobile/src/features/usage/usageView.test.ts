// Copyright(C) 2026 Advanced Micro Devices, Inc. All rights reserved.
// SPDX-License-Identifier: MIT

import { formatTokens, niceMax } from '@webui/utils/usage.core';

import { tokenTickFractions } from './usageView';

const labels = (max: number) => {
    const top = niceMax(max);
    return tokenTickFractions(top).map((f) => formatTokens(top * f));
};

describe('tokenTickFractions', () => {
    it('never repeats an axis label', () => {
        for (const max of [0, 1, 2, 3, 4, 7, 12, 999, 1500, 25_000, 3_200_000]) {
            const l = labels(max);
            expect(new Set(l).size).toBe(l.length);
        }
    });

    it('gives an all-zero series a 0 and a 1', () => {
        expect(labels(0)).toEqual(['1', '0']);
    });

    it('gives a small max distinct ticks', () => {
        expect(labels(3)).toEqual(['3', '2', '0']);
    });
});
