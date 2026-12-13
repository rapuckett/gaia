// Copyright(C) 2026 Advanced Micro Devices, Inc. All rights reserved.
// SPDX-License-Identifier: MIT

import { formatBytes } from '@webui/components/setup/format';
import { isolate } from '@webui/i18n/registry';

import type { Translate } from '@/i18n/useT';

import type { OfflineDownloadState } from '../../../optional-modules/gaia-offline-engine';
import { spaceNeeded } from './downloadText';
import type { OfflineModelEntry } from './modelFiles';

/** What this phone has, read from the native side; a null is a figure not read yet. */
export interface DeviceFacts {
    /** Installed memory. */
    physicalBytes: number | null;
    /** os_proc_available_memory: what the app may still allocate. */
    availableBytes: number | null;
    /** Free storage where the models go. */
    freeBytes: number | null;
}

export type ModelFit = { ok: true } | { ok: false; kind: 'memory' | 'available' | 'storage'; need: number; have: number };

const GIB = 1024 ** 3;

/** Whole gigabytes of installed memory, as phones are sold: a 4 GB phone reports 4 GiB. */
function memoryGb(bytes: number): string {
    return isolate(`${Math.round(bytes / GIB)} GB`, 'ltr');
}

/**
 * Whether this phone can hold the model: its memory, then, when files are still to come, its free storage (what is left to
 * download plus the 2 GB margin). A figure not read yet never refuses.
 */
export function modelFit(model: OfflineModelEntry, device: DeviceFacts, download: OfflineDownloadState | null): ModelFit {
    const { kind, bytes } = model.memory;
    const have = kind === 'physical' ? device.physicalBytes : device.availableBytes;
    if (have !== null && have < bytes) return { ok: false, kind: kind === 'physical' ? 'memory' : 'available', need: bytes, have };
    const phase = download?.phase ?? 'none';
    if (device.freeBytes !== null && (phase === 'none' || phase === 'paused' || phase === 'stopped')) {
        const need = spaceNeeded(download, model.bytes);
        if (device.freeBytes < need) return { ok: false, kind: 'storage', need, have: device.freeBytes };
    }
    return { ok: true };
}

/** The sentence under a refused row, with the real numbers. */
export function fitReason(t: Translate, model: OfflineModelEntry, fit: ModelFit): string | null {
    if (fit.ok) return null;
    switch (fit.kind) {
        case 'memory':
            return t('mobileApp.offline.fit.memory', { need: isolate(model.memory.label, 'ltr'), have: memoryGb(fit.have) });
        case 'available':
            return t('mobileApp.offline.fit.available', { need: isolate(model.memory.label, 'ltr'), have: isolate(formatBytes(fit.have), 'ltr') });
        case 'storage':
            return t('mobileApp.offline.fit.storage', { need: isolate(formatBytes(fit.need), 'ltr'), have: isolate(formatBytes(fit.have), 'ltr') });
    }
}
