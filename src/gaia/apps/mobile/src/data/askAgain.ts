// Copyright(C) 2026 Advanced Micro Devices, Inc. All rights reserved.
// SPDX-License-Identifier: MIT

import type { QueryClient } from '@tanstack/react-query';

/**
 * Asks again for everything on screen that failed or is still out. A request sent to a silent PC can hang for minutes
 * after the PC is back, and a plain refetch would only join it.
 */
export function askAgainUnanswered(queryClient: QueryClient): void {
    const unanswered = queryClient
        .getQueryCache()
        .findAll({ type: 'active' })
        .filter((q) => q.queryKey[0] !== 'pairing' && (q.state.fetchStatus === 'fetching' || q.state.status === 'error'));
    const set = new Set(unanswered);
    void Promise.all(unanswered.map((q) => q.cancel({ revert: true, silent: true }))).then(() =>
        queryClient.refetchQueries({ predicate: (q) => set.has(q) }),
    );
}
