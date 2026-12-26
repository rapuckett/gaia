// Copyright(C) 2026 Advanced Micro Devices, Inc. All rights reserved.
// SPDX-License-Identifier: MIT

import { fitHeader, headerLayouts, titleSample } from './headerFit';

const fit = (room: number, { narrow = true, panel = true, sign = false } = {}) => fitHeader(headerLayouts(narrow, panel), room, 70, sign, 44, 8);

describe('titleSample', () => {
    it('is about six letters, or the whole of a shorter title', () => {
        expect(titleSample('Garden cleanup plan')).toBe('Garden…');
        expect(titleSample('Taxes')).toBe('Taxes');
    });
});

describe('fitHeader', () => {
    it('keeps every button while the title has its room and an 8 pt gap', () => {
        expect(fit(3 * 44 + 8 + 70)).toEqual({ layout: { activity: true, more: true, panel: true }, title: true });
    });

    it('moves activity first, then the panel, and only then drops the title', () => {
        expect(fit(3 * 44 + 8 + 69)).toEqual({ layout: { activity: false, more: true, panel: true }, title: true });
        expect(fit(2 * 44 + 8 + 69)).toEqual({ layout: { activity: false, more: true, panel: false }, title: true });
        expect(fit(44 + 8 + 69)).toEqual({ layout: { activity: false, more: true, panel: false }, title: false });
    });

    it('folds a wide header into More before moving anything else', () => {
        expect(fit(3 * 44 + 8 + 70, { narrow: false }).layout).toEqual({ activity: true, more: true, panel: true });
    });

    it('never moves the unreachable sign, and counts it', () => {
        expect(fit(3 * 44 + 8 + 70, { sign: true }).layout).toEqual({ activity: false, more: true, panel: true });
    });

    it('keeps the fullest layout until both widths are known', () => {
        expect(fitHeader(headerLayouts(true, true), null, 70, false, 44, 8).layout.activity).toBe(true);
    });
});
