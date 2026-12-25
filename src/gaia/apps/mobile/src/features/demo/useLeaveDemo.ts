// Copyright(C) 2026 Advanced Micro Devices, Inc. All rights reserved.
// SPDX-License-Identifier: MIT

import { useRouter } from 'expo-router';
import { useCallback } from 'react';

import { endDemo } from '@/state/demo';

/** Ends the demo; `pairNext` goes on to how to pair, else the welcome. */
export function useLeaveDemo(): (pairNext: boolean) => void {
    const router = useRouter();
    return useCallback(
        (pairNext) => {
            // Off the demo's chat first: the route outlives the demo, and the next PC doesn't have that chat.
            router.replace('/');
            setTimeout(() => endDemo(pairNext), 0);
        },
        [router],
    );
}
