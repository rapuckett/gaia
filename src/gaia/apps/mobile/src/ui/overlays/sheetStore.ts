// Copyright(C) 2026 Advanced Micro Devices, Inc. All rights reserved.
// SPDX-License-Identifier: MIT

import type { ReactNode } from 'react';

export interface SheetEntry {
    id: string;
    open: boolean;
    onClose: (reason?: 'blur') => void;
    title?: string;
    /** The title is a file name: two lines at most, and the body starts with the whole name when they can't hold it. */
    fileTitle?: boolean;
    children?: ReactNode;
    footer?: ReactNode;
    dismissible: boolean;
    /** testID of the scrollable body, for device tests. */
    scrollTestID?: string;
    /** While true, the body scrolls to its end whenever its content grows, so a notice added at the bottom shows above the footer. */
    scrollToEnd?: boolean;
    /** False for a sheet that shows no header tag, as the one the tag itself opens. */
    tagged?: boolean;
    /** Caps how far the title grows with the system text size. */
    maxScale?: number;
    /** The SheetScope that hosts it; unset for the app's own host. */
    scope?: string;
    /** The sheet whose content opened it; such a sheet shows over that one instead of waiting. */
    parent?: string;
    /** Shows over the sheet already open in its scope instead of waiting; it outlives that sheet. */
    over?: boolean;
    /** Opened from where text must be exact, which the host's own place can't know. */
    exact?: boolean;
    /** Who opened it, so it can tell its own sheet from one that covers it. */
    owner?: string;
}

export interface SheetState {
    /** The sheet on screen, including while it animates out. */
    active?: string;
    /** Sheets opened from inside the active one (or from each other), drawn over it, last on top. */
    stacked: string[];
    /** Sheets that asked to open and are waiting for the active one to go. */
    queue: string[];
    entries: Record<string, SheetEntry>;
}

const EMPTY: SheetState = { stacked: [], queue: [], entries: {} };

let state: SheetState = EMPTY;
const listeners = new Set<() => void>();

function set(next: SheetState) {
    state = next;
    listeners.forEach((l) => l());
}

/** `id` and every stacked sheet opened, directly or not, from it. */
function withChildren(s: SheetState, id: string): Set<string> {
    const ids = new Set([id]);
    for (const child of s.stacked) {
        const parent = s.entries[child]?.parent;
        if (parent && ids.has(parent)) ids.add(child);
    }
    return ids;
}

function without(entries: SheetState['entries'], ids: Set<string>): SheetState['entries'] {
    return Object.fromEntries(Object.entries(entries).filter(([id]) => !ids.has(id)));
}

function promote(s: SheetState): SheetState {
    if (s.active || s.queue.length === 0) return s;
    const [active, ...queue] = s.queue;
    return { ...s, active, queue };
}

export const sheetStore = {
    subscribe(listener: () => void) {
        listeners.add(listener);
        return () => {
            listeners.delete(listener);
        };
    },
    getState: () => state,

    /** A `Sheet` with `open` set: shows it now, over its parent sheet, or after the sheet on screen has fully gone. */
    present(entry: SheetEntry) {
        const known = state.entries[entry.id];
        const entries = { ...state.entries, [entry.id]: entry };
        if (known) return set({ ...state, entries });
        const { parent } = entry;
        const over = entry.over && !!state.active && state.entries[state.active]?.scope === entry.scope;
        if (over || (parent && (parent === state.active || state.stacked.includes(parent)))) {
            return set({ ...state, entries, stacked: [...state.stacked, entry.id] });
        }
        set(promote({ ...state, entries, queue: [...state.queue, entry.id] }));
    },

    /** A `Sheet` closed or unmounted. One on screen keeps its place until `finished`. */
    release(id: string) {
        const entry = state.entries[id];
        if (!entry) return;
        if (state.active === id || state.stacked.includes(id)) {
            if (entry.open) set({ ...state, entries: { ...state.entries, [id]: { ...entry, open: false } } });
            return;
        }
        const { [id]: _gone, ...entries } = state.entries;
        set({ ...state, entries, queue: state.queue.filter((q) => q !== id) });
    },

    /** A sheet on screen has finished animating out, taking the sheets opened from it along; after the active one, the next may open. */
    finished(id: string) {
        if (state.stacked.includes(id)) {
            const gone = withChildren(state, id);
            return set({ ...state, entries: without(state.entries, gone), stacked: state.stacked.filter((s) => !gone.has(s)) });
        }
        if (state.active !== id) return;
        const gone = withChildren(state, id);
        // One shown over it that it didn't open stays, as the sheet on screen now.
        const left = state.stacked.filter((s) => !gone.has(s));
        for (const s of left) if (!state.entries[s]?.open) gone.add(s);
        const kept = left.filter((s) => !gone.has(s));
        set(promote({ ...state, entries: without(state.entries, gone), active: undefined, stacked: [], queue: [...kept, ...state.queue] }));
    },

    reset() {
        set(EMPTY);
    },
};
