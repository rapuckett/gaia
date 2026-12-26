// Copyright(C) 2026 Advanced Micro Devices, Inc. All rights reserved.
// SPDX-License-Identifier: MIT

import { revealOffset } from './sheetScroll';

describe('revealOffset', () => {
    it('scrolls just far enough to show what ends below the body', () => {
        expect(revealOffset(480, 520, 100, 300)).toBe(220);
    });
    it('leaves what already shows where it is', () => {
        expect(revealOffset(360, 400, 100, 300)).toBeNull();
        expect(revealOffset(80, 120, 100, 300)).toBeNull();
    });
    it('keeps the top of one taller than the body', () => {
        expect(revealOffset(350, 900, 100, 300)).toBe(350);
    });
    it('does nothing before the body has been measured', () => {
        expect(revealOffset(480, 520, 0, 0)).toBeNull();
    });
});
