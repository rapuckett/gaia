// Copyright(C) 2026 Advanced Micro Devices, Inc. All rights reserved.
// SPDX-License-Identifier: MIT

import { readFileSync } from 'fs';
import { resolve } from 'path';
import { describe, expect, it } from 'vitest';

import { INDEX_FAILURE_AWAY, isStandInFailure } from '../documentFailure';

describe('the PC stand-in failure sentence', () => {
    it('matches the backend constant', () => {
        const source = readFileSync(resolve(__dirname, '../../../../../ui/utils.py'), 'utf8');
        const match = /^INDEX_FAILURE_AWAY = "(.*)"$/m.exec(source);
        expect(match, 'INDEX_FAILURE_AWAY not found in src/gaia/ui/utils.py').not.toBeNull();
        expect(INDEX_FAILURE_AWAY).toBe(match![1]);
    });

    it('is recognized bare and after a file name, and nothing else', () => {
        expect(isStandInFailure(INDEX_FAILURE_AWAY)).toBe(true);
        expect(isStandInFailure(`scan.pdf: ${INDEX_FAILURE_AWAY}`)).toBe(true);
        expect(isStandInFailure('RAG indexing failed for scan.pdf: the file is damaged')).toBe(false);
        expect(isStandInFailure('')).toBe(false);
        expect(isStandInFailure(null)).toBe(false);
    });
});
