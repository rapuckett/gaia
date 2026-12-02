// Copyright(C) 2026 Advanced Micro Devices, Inc. All rights reserved.
// SPDX-License-Identifier: MIT

import { keepPreviousData, useMutation, useQuery, useQueryClient } from '@tanstack/react-query';

import type { UsageReport } from '@/api/client.types';

import { useGaiaClient } from './GaiaClientProvider';
import { requireClient } from './queries';

export const usageKeys = {
    all: ['usage'] as const,
    days: (days: number) => ['usage', days] as const,
};

/** The Usage screen's report for the last `days` days; the old range stays on screen while a new one loads. */
export function useUsage(days: number) {
    const client = useGaiaClient();
    return useQuery<UsageReport>({
        queryKey: usageKeys.days(days),
        enabled: client !== null,
        placeholderData: keepPreviousData,
        queryFn: ({ signal }) => requireClient(client).getUsage(days, { signal }),
    });
}

/** Forgets the PC's usage history; every range is read again. */
export function useClearUsage() {
    const client = useGaiaClient();
    const queryClient = useQueryClient();
    return useMutation<{ cleared: number }, Error, void>({
        mutationFn: () => requireClient(client).clearUsage(),
        onSuccess: () => queryClient.invalidateQueries({ queryKey: usageKeys.all }),
    });
}
