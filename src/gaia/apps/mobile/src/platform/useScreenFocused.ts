// Copyright(C) 2026 Advanced Micro Devices, Inc. All rights reserved.
// SPDX-License-Identifier: MIT

import { useIsFocused } from 'expo-router';

/** Whether this screen is the one showing; true outside a route tree (dev scenes, tests), where nothing can cover it. */
export function useScreenFocused(): boolean {
    try {
        return useIsFocused();
    } catch (err) {
        // Thrown before any hook state is touched, so the hook order stays the same on every render.
        if (err instanceof Error && err.message.includes('focus context')) return true;
        throw err;
    }
}
