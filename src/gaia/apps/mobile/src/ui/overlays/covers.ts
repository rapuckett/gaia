// Copyright(C) 2026 Advanced Micro Devices, Inc. All rights reserved.
// SPDX-License-Identifier: MIT

import { sheetStore } from './sheetStore';

// The scopes of the native windows (Modals) open over the app, the last on top.
let windows: readonly string[] = [];
const listeners = new Set<() => void>();
const set = (next: readonly string[]) => {
    windows = next;
    listeners.forEach((tell) => tell());
};

/** Says a native window opened over what was there; returns its closing. */
export function openWindow(scope: string): () => void {
    set([...windows, scope]);
    return () => set(windows.filter((open) => open !== scope));
}

export function subscribeCovers(onChange: () => void): () => void {
    listeners.add(onChange);
    const unsubscribe = sheetStore.subscribe(onChange);
    return () => {
        listeners.delete(onChange);
        unsubscribe();
    };
}

/** Where a scope sits; one still opening is on top. */
const levelOf = (scope: string | undefined): number => {
    if (scope === undefined) return -1;
    const at = windows.indexOf(scope);
    return at < 0 ? windows.length : at;
};

/** Whether a window or a sheet is over what `scope` shows. A sheet `owner` opened itself doesn't count, nor one in a window below. */
export function isCovered(scope: string | undefined, owner?: string): boolean {
    const level = levelOf(scope);
    if (level < windows.length - 1) return true;
    const { active, stacked, entries } = sheetStore.getState();
    return [active, ...stacked].some((id) => {
        const sheet = id === undefined ? undefined : entries[id];
        return !!sheet && (owner === undefined || sheet.owner !== owner) && (sheet.scope === scope || levelOf(sheet.scope) > level);
    });
}
