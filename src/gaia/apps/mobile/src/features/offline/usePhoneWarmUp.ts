// Copyright(C) 2026 Advanced Micro Devices, Inc. All rights reserved.
// SPDX-License-Identifier: MIT

import { useEffect } from 'react';
import { AppState } from 'react-native';

import type { OfflineModelKey } from './modelFiles';
import { useOfflineStore } from './offlineStore';

/**
 * Loads the phone model a new chat will use while New chat is open, and again each time the app comes back to the front,
 * so the first message doesn't wait on the load. Null loads nothing. The store unloads it in the background.
 */
export function usePhoneWarmUp(key: OfflineModelKey | null): void {
    const ready = useOfflineStore((s) => (key ? s.models[key].download?.phase === 'ready' : false));
    useEffect(() => {
        if (!key || !ready) return;
        const warm = () => void useOfflineStore.getState().warm(key);
        warm();
        const sub = AppState.addEventListener('change', (state) => {
            if (state === 'active') warm();
        });
        return () => sub.remove();
    }, [key, ready]);
}
