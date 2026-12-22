// Copyright(C) 2026 Advanced Micro Devices, Inc. All rights reserved.
// SPDX-License-Identifier: MIT

import { useQueryClient } from '@tanstack/react-query';
import { useEffect } from 'react';

import type { SystemStatus } from '@/api/client.types';
import { queryKeys, useGaiaClient } from '@/data';

/**
 * Asks the PC to get its chat model ready while New chat is open, as the desktop's New chat does, so the first message
 * doesn't wait on the load. The PC debounces repeats. The answer goes into the cached status, so the warm-up line shows
 * and the status is read often until it ends. A failed request is logged; sending still works without it.
 */
export function usePcWarmUp(enabled: boolean): void {
    const client = useGaiaClient();
    const queryClient = useQueryClient();
    useEffect(() => {
        if (!enabled || client === null) return;
        const controller = new AbortController();
        client.requestWarmUp(false, { signal: controller.signal }).then(
            (warmUp) => queryClient.setQueryData<SystemStatus>(queryKeys.systemStatus, (status) => (status ? { ...status, warm_up: warmUp } : status)),
            (err: unknown) => {
                if (controller.signal.aborted) return;
                console.warn(`Could not ask the PC to get its chat model ready; it loads with the first message instead: ${err instanceof Error ? err.message : String(err)}`);
            },
        );
        return () => controller.abort();
    }, [enabled, client, queryClient]);
}
