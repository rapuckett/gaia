// Copyright(C) 2026 Advanced Micro Devices, Inc. All rights reserved.
// SPDX-License-Identifier: MIT

import { eyesFit, startEyesState } from './startEyesState';

describe('start eyes', () => {
    it('greets, reads while the user types, and waits in amber', () => {
        expect(startEyesState({ reading: false, waiting: false })).toBe('happy');
        expect(startEyesState({ reading: true, waiting: false })).toBe('read');
        expect(startEyesState({ reading: true, waiting: true })).toBe('wait');
    });

    it('steps aside when the keyboard leaves under 420 pt (an SE at 320 wide), stays on a tall phone', () => {
        expect(eyesFit(568, 0)).toBe(true);
        expect(eyesFit(568, 260)).toBe(false);
        expect(eyesFit(852, 336)).toBe(true);
    });
});
