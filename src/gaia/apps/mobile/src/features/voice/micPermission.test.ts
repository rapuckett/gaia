// Copyright(C) 2026 Advanced Micro Devices, Inc. All rights reserved.
// SPDX-License-Identifier: MIT

import { micStatusOf } from './micPermission';

describe('micStatusOf', () => {
    it.each([
        [{ status: 'granted', canAskAgain: true, granted: true }, 'granted'],
        [{ status: 'undetermined', canAskAgain: true, granted: false }, 'undetermined'],
        [{ status: 'denied', canAskAgain: true, granted: false }, 'denied'],
        [{ status: 'denied', canAskAgain: false, granted: false }, 'blocked'],
    ] as const)('maps %j to %s', (response, expected) => {
        expect(micStatusOf(response)).toBe(expected);
    });
});
