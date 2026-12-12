// Copyright(C) 2026 Advanced Micro Devices, Inc. All rights reserved.
// SPDX-License-Identifier: MIT

import AsyncStorage from '@react-native-async-storage/async-storage';
import { create } from 'zustand';

// The key webui keeps its copy under (components/PermissionPrompt.tsx).
const KEY = 'gaia:always-allow-everywhere';

interface AlwaysEverywhereState {
    /** Whether "Always allow" keeps the grant for every chat: the person's last choice, unticked at first. */
    on: boolean;
    set(on: boolean): void;
}

export const useAlwaysEverywhere = create<AlwaysEverywhereState>((set) => ({
    on: false,
    set(on) {
        set({ on });
        const saving = on ? AsyncStorage.setItem(KEY, '1') : AsyncStorage.removeItem(KEY);
        saving.catch((err: unknown) => console.warn('[permissions] could not save the "every chat" choice; the next prompt starts unticked', err));
    },
}));

AsyncStorage.getItem(KEY)
    .then((saved) => {
        if (saved === '1') useAlwaysEverywhere.setState({ on: true });
    })
    .catch((err: unknown) => console.warn('[permissions] could not read the "every chat" choice; it starts unticked', err));
