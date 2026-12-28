// Copyright(C) 2026 Advanced Micro Devices, Inc. All rights reserved.
// SPDX-License-Identifier: MIT

import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

const { onDrawnFrame } = await vi.importActual<typeof import('../drawnFrame')>('../drawnFrame');

describe('onDrawnFrame', () => {
    beforeEach(() => vi.useFakeTimers());
    afterEach(() => vi.useRealTimers());

    it('reports once, after the frame that draws what was committed', () => {
        const drawn = vi.fn();
        onDrawnFrame(drawn);
        vi.advanceTimersToNextFrame();
        expect(drawn).not.toHaveBeenCalled();
        vi.advanceTimersToNextFrame();
        expect(drawn).toHaveBeenCalledTimes(1);
        vi.advanceTimersByTime(1000);
        expect(drawn).toHaveBeenCalledTimes(1);
    });

    it.each([0, 1])('reports nothing once called off after %i frames', (n) => {
        const drawn = vi.fn();
        const stop = onDrawnFrame(drawn);
        for (let i = 0; i < n; i++) vi.advanceTimersToNextFrame();
        stop();
        vi.advanceTimersByTime(1000);
        expect(drawn).not.toHaveBeenCalled();
    });
});
