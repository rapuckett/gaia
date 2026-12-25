// Copyright(C) 2026 Advanced Micro Devices, Inc. All rights reserved.
// SPDX-License-Identifier: MIT

import AsyncStorage from '@react-native-async-storage/async-storage';

import { inDemo } from './demo';

// Phone-only: when each paired PC last answered a health check, by PC id. Never sent anywhere or logged.
const KEY = 'gaia:pc-last-reached';

/** A PC that keeps answering is written at most this often. */
export const LAST_REACHED_WRITE_MS = 60_000;

const lastWrite = new Map<string, number>();
let queue: Promise<unknown> = Promise.resolve();

async function readAll(): Promise<Record<string, string>> {
    const raw = await AsyncStorage.getItem(KEY);
    if (!raw) return {};
    try {
        const parsed: unknown = JSON.parse(raw);
        return parsed && typeof parsed === 'object' ? (parsed as Record<string, string>) : {};
    } catch (err) {
        console.warn('Could not read when each PC was last reached; starting over', err);
        return {};
    }
}

// One write at a time, so two PCs answering together don't overwrite each other's entry.
function update(change: (all: Record<string, string>) => void): Promise<void> {
    const run = queue.then(async () => {
        const all = await readAll();
        change(all);
        await AsyncStorage.setItem(KEY, JSON.stringify(all));
    });
    queue = run.catch(() => undefined);
    return run;
}

/** When each paired PC last answered, ISO 8601 by PC id. */
export function readLastReached(): Promise<Record<string, string>> {
    return readAll();
}

/** Notes that this PC just answered a health check; writes at most once a minute per PC, and never for the demo's own checks. */
export function markPcReached(pcId: string | null | undefined, now: number = Date.now()): void {
    if (!pcId || inDemo()) return;
    const last = lastWrite.get(pcId);
    if (last !== undefined && now - last < LAST_REACHED_WRITE_MS) return;
    lastWrite.set(pcId, now);
    update((all) => {
        all[pcId] = new Date(now).toISOString();
    }).catch((err: unknown) => console.warn('Could not save when the PC was last reached', err));
}

/** Drops a forgotten PC's value; resolves once it is gone. */
export function clearPcLastReached(pcId: string): Promise<void> {
    lastWrite.delete(pcId);
    return update((all) => {
        delete all[pcId];
    });
}

/** Test seam: forget the throttle. */
export function resetLastReachedThrottle(): void {
    lastWrite.clear();
}
