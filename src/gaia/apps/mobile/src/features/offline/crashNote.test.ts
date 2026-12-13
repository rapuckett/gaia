// Copyright(C) 2026 Advanced Micro Devices, Inc. All rights reserved.
// SPDX-License-Identifier: MIT

import { crashNoteKey } from './crashNote';

describe('crashNoteKey', () => {
    it.each(['open', 'prefill', 'stream'])('maps %s to its own sentence', (step) => {
        expect(crashNoteKey(step)).toBe(`mobileApp.offline.lastCrash.${step}`);
    });

    it('maps any other step to unknown', () => {
        expect(crashNoteKey('teardown')).toBe('mobileApp.offline.lastCrash.unknown');
        expect(crashNoteKey('')).toBe('mobileApp.offline.lastCrash.unknown');
    });
});
