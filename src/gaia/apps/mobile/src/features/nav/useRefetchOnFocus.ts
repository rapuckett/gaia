// Copyright(C) 2026 Advanced Micro Devices, Inc. All rights reserved.
// SPDX-License-Identifier: MIT

import { useQueryClient, type QueryKey } from '@tanstack/react-query';
import { useFocusEffect } from 'expo-router';
import { useCallback, useEffect, useRef } from 'react';

/** Reads these queries again whenever the screen regains focus (a deep link back, a return from another screen); the first focus is the mount, which has just fetched them. */
export function useRefetchOnFocus(keys: readonly QueryKey[]) {
    const queryClient = useQueryClient();
    const mounted = useRef(false);
    const latest = useRef(keys);
    useEffect(() => {
        latest.current = keys;
    });
    useFocusEffect(
        useCallback(() => {
            if (!mounted.current) {
                mounted.current = true;
                return;
            }
            for (const queryKey of latest.current) void queryClient.refetchQueries({ queryKey, type: 'active' });
        }, [queryClient]),
    );
}
