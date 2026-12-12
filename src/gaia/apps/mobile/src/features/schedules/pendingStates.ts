// Copyright(C) 2026 Advanced Micro Devices, Inc. All rights reserved.
// SPDX-License-Identifier: MIT

import { useCallback, useState } from 'react';

export type PendingState = 'active' | 'paused' | 'deleted';

interface Pending {
    state: PendingState;
    at: number;
    /** When the PC answered the change; unset while it is still in flight. */
    settledAt?: number;
}

/** A pending state nobody confirmed this long is dropped, so a change made elsewhere can't be hidden for good. */
const PENDING_MAX_MS = 60_000;

/** One row in the latest list read: its state (undefined when gone) and when that read finished. */
export interface Observed {
    state: Exclude<PendingState, 'deleted'> | undefined;
    readAt: number;
}

/**
 * What the user just did to a row (paused, resumed, deleted), shown until a list read made after the PC answered
 * says the same, so a list fetched before the change can't flip the row back. `observe` reads a row's state in the
 * latest list; `stamp` changes with every read.
 */
export function usePendingStates(observe: (id: string) => Observed, stamp: number) {
    const [pending, setPending] = useState<Record<string, Pending>>({});
    const set = useCallback((id: string, state: PendingState) => setPending((p) => ({ ...p, [id]: { state, at: Date.now() } })), []);
    const settle = useCallback(
        (id: string) => setPending((p) => (p[id] ? { ...p, [id]: { ...p[id]!, settledAt: Date.now() } } : p)),
        [],
    );
    const clear = useCallback(
        (id: string) =>
            setPending((p) => {
                if (!(id in p)) return p;
                const { [id]: _gone, ...rest } = p;
                return rest;
            }),
        [],
    );
    // Pruned when a new list read arrives (state adjusted during render, not in an effect).
    const [seenStamp, setSeenStamp] = useState(stamp);
    if (seenStamp !== stamp) {
        setSeenStamp(stamp);
        const kept = Object.entries(pending).filter(([id, v]) => {
            const seen = observe(id);
            if (seen.readAt - v.at >= PENDING_MAX_MS) return false;
            const agrees = seen.state === (v.state === 'deleted' ? undefined : v.state);
            return !(v.settledAt !== undefined && seen.readAt > v.settledAt && agrees);
        });
        if (kept.length !== Object.keys(pending).length) setPending(Object.fromEntries(kept));
    }
    return { pending, set, settle, clear };
}
