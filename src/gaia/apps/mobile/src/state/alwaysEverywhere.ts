// Copyright(C) 2026 Advanced Micro Devices, Inc. All rights reserved.
// SPDX-License-Identifier: MIT

import { create } from 'zustand';

import { appStorage, settleOn, storageSide } from './appStorage';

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
        const saving = on ? appStorage.setItem(KEY, '1') : appStorage.removeItem(KEY);
        saving.catch((err: unknown) => console.warn('[permissions] could not save the "every chat" choice; the next prompt starts unticked', err));
    },
}));

const side = storageSide();
side.getItem(KEY)
    .then((saved) => {
        if (saved === '1') settleOn(side, () => useAlwaysEverywhere.setState({ on: true }));
    })
    .catch((err: unknown) => console.warn('[permissions] could not read the "every chat" choice; it starts unticked', err));
