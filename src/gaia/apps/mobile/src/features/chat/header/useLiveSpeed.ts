// Copyright(C) 2026 Advanced Micro Devices, Inc. All rights reserved.
// SPDX-License-Identifier: MIT

import { useEffect, useState } from 'react';

import { LIVE_MIN_MS, liveRate } from '@webui/stores/liveSpeedStore';

import type { StreamEvent } from '@/api/client.types';
import { arrivalOf } from '@/state/eventArrival';

const TICK_MS = 500;

/** Tokens per second of the answer being written, from the stream's `speed` events; null when none is live. */
export function useLiveSpeed(sessionId: string, events: readonly StreamEvent[], busy: boolean): number | null {
    const [now, setNow] = useState(() => Date.now());
    // A reading goes stale on its own when events stop, so the clock keeps ticking while an answer runs.
    useEffect(() => {
        if (!busy) return undefined;
        const timer = setInterval(() => setNow(Date.now()), TICK_MS);
        return () => clearInterval(timer);
    }, [busy]);

    let last: StreamEvent | undefined;
    for (let i = events.length - 1; i >= 0 && !last; i--) if (events[i]!.type === 'speed') last = events[i];
    const { tokens, ms } = (last ?? {}) as { tokens?: number; ms?: number };
    const at = last ? arrivalOf(last) : undefined;
    if (!busy || tokens == null || ms == null || at == null || ms < LIVE_MIN_MS || tokens <= 0) return null;
    return liveRate({ sessionId, tokens, ms, at }, sessionId, busy, 0, Math.max(now, at));
}
