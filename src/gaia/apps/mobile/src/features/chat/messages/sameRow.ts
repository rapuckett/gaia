// Copyright(C) 2026 Advanced Micro Devices, Inc. All rights reserved.
// SPDX-License-Identifier: MIT

import type { MessageContext } from './useMessageActions';

/** A row re-renders when a prop changed; `context` is a fresh object per list build, so it is compared by its fields. */
export function sameRowProps<P extends { context?: MessageContext }>(prev: P, next: P): boolean {
    const keys = new Set([...Object.keys(prev), ...Object.keys(next)]) as Set<keyof P>;
    for (const key of keys) {
        if (key === 'context') {
            if (prev.context?.laterTurns !== next.context?.laterTurns || prev.context?.latest !== next.context?.latest) return false;
        } else if (!Object.is(prev[key], next[key])) return false;
    }
    return true;
}
