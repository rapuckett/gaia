// Copyright(C) 2026 Advanced Micro Devices, Inc. All rights reserved.
// SPDX-License-Identifier: MIT

import { create } from 'zustand';

interface KeyAccepted {
    accepted: boolean;
    set(accepted: boolean): void;
}

/** Set once the key screen connected a provider, so the download step can say which model answers. */
export const useKeyAccepted = create<KeyAccepted>((set) => ({ accepted: false, set: (accepted) => set({ accepted }) }));
