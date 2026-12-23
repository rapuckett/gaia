// Copyright(C) 2026 Advanced Micro Devices, Inc. All rights reserved.
// SPDX-License-Identifier: MIT

import { outline, RING_GAP } from './SendRing';

describe('the send ring outline', () => {
    it('is the button plus the gap on every side, whatever the width', () => {
        for (const width of [44, 96, 140]) {
            const ring = outline({ width, height: 44 }, 12);
            expect(ring.width).toBe(width + 2 * RING_GAP);
            expect(ring.height).toBe(44 + 2 * RING_GAP);
        }
    });

    it('is longer for a wider button, so the fill still ends where it began', () => {
        expect(outline({ width: 140, height: 44 }, 12).length).toBeGreaterThan(outline({ width: 44, height: 44 }, 12).length);
    });
});
