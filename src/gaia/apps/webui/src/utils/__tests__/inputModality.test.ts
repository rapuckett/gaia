// Copyright(C) 2026 Advanced Micro Devices, Inc. All rights reserved.
// SPDX-License-Identifier: MIT

import { afterEach, describe, expect, it } from 'vitest';
import { trackInputModality } from '../inputModality';

describe('trackInputModality', () => {
    let stop = () => {};
    afterEach(() => stop());

    it('marks the page after a press and clears the mark on a key', () => {
        stop = trackInputModality();
        expect(document.documentElement.hasAttribute('data-pointer')).toBe(false);
        document.dispatchEvent(new Event('pointerdown'));
        expect(document.documentElement.hasAttribute('data-pointer')).toBe(true);
        document.dispatchEvent(new KeyboardEvent('keydown', { key: 'Tab' }));
        expect(document.documentElement.hasAttribute('data-pointer')).toBe(false);
    });

    it('does not take a lone modifier for the keyboard', () => {
        stop = trackInputModality();
        document.dispatchEvent(new Event('pointerdown'));
        document.dispatchEvent(new KeyboardEvent('keydown', { key: 'Shift' }));
        expect(document.documentElement.hasAttribute('data-pointer')).toBe(true);
    });

    it('stops listening and clears its mark when removed', () => {
        stop = trackInputModality();
        document.dispatchEvent(new Event('pointerdown'));
        stop();
        expect(document.documentElement.hasAttribute('data-pointer')).toBe(false);
        document.dispatchEvent(new Event('pointerdown'));
        expect(document.documentElement.hasAttribute('data-pointer')).toBe(false);
    });
});
