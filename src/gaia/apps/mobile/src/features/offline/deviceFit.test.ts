// Copyright(C) 2026 Advanced Micro Devices, Inc. All rights reserved.
// SPDX-License-Identifier: MIT

import { downloadState } from '@/test-support/fakeOfflineEngine';

import { modelFit } from './deviceFit';
import { SPACE_MARGIN_BYTES } from './engineConfig';
import { OFFLINE_MODELS } from './modelFiles';

const { small, large } = OFFLINE_MODELS;
const GIB = 1024 ** 3;
const ROOMY = { physicalBytes: 8 * GIB, availableBytes: 5_000_000_000, freeBytes: 120_000_000_000 };

describe('device fit', () => {
    it('holds Large to 8 GB of installed memory and says what the phone has', () => {
        expect(modelFit(large, ROOMY, downloadState('none'))).toEqual({ ok: true });
        expect(modelFit(large, { ...ROOMY, physicalBytes: 4 * GIB }, downloadState('none'))).toEqual({ ok: false, kind: 'memory', need: large.memory.bytes, have: 4 * GIB });
        // A 6 GB phone and an 8 GB one that reports a bit under 8 GiB.
        expect(modelFit(large, { ...ROOMY, physicalBytes: 6 * GIB }, downloadState('none')).ok).toBe(false);
        expect(modelFit(large, { ...ROOMY, physicalBytes: 7.45 * GIB }, downloadState('none')).ok).toBe(true);
        expect(modelFit(large, { ...ROOMY, physicalBytes: 5.6 * GIB }, downloadState('none')).ok).toBe(false);
    });

    it('holds Small to about 2 GB the app may still allocate', () => {
        expect(modelFit(small, { ...ROOMY, availableBytes: 2_000_000_000 }, downloadState('none', {}, 'small'))).toEqual({ ok: true });
        expect(modelFit(small, { ...ROOMY, availableBytes: 1_900_000_000 }, downloadState('none', {}, 'small'))).toEqual({ ok: false, kind: 'available', need: 2_000_000_000, have: 1_900_000_000 });
    });

    it('needs the model plus 2 GB free before a download, with the real figures', () => {
        const need = large.bytes + SPACE_MARGIN_BYTES;
        expect(modelFit(large, { ...ROOMY, freeBytes: 10_200_000_000 }, downloadState('none'))).toEqual({ ok: false, kind: 'storage', need, have: 10_200_000_000 });
        expect(modelFit(large, { ...ROOMY, freeBytes: need }, downloadState('none')).ok).toBe(true);
        expect(modelFit(large, { ...ROOMY, freeBytes: need - 1 }, downloadState('none')).ok).toBe(false);
    });

    it('counts only what is left for a part-done download, and nothing for one that is running or ready', () => {
        const left = large.bytes - 40_000_000_000 + SPACE_MARGIN_BYTES;
        const paused = downloadState('paused', { receivedBytes: 40_000_000_000 });
        expect(modelFit(large, { ...ROOMY, freeBytes: left }, paused).ok).toBe(true);
        expect(modelFit(large, { ...ROOMY, freeBytes: left - 1 }, paused)).toMatchObject({ ok: false, kind: 'storage', need: left });
        expect(modelFit(large, { ...ROOMY, freeBytes: 1 }, downloadState('downloading', { receivedBytes: 40_000_000_000 })).ok).toBe(true);
        expect(modelFit(large, { ...ROOMY, freeBytes: 1 }, downloadState('ready')).ok).toBe(true);
    });

    it('refuses memory before storage, and never refuses on a figure it has not read', () => {
        expect(modelFit(large, { physicalBytes: 4 * GIB, availableBytes: null, freeBytes: 1 }, downloadState('none'))).toMatchObject({ kind: 'memory' });
        expect(modelFit(large, { physicalBytes: null, availableBytes: null, freeBytes: null }, downloadState('none'))).toEqual({ ok: true });
    });
});
