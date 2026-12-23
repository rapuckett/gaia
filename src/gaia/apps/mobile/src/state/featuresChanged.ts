// Copyright(C) 2026 Advanced Micro Devices, Inc. All rights reserved.
// SPDX-License-Identifier: MIT

import type { FeaturesChanged } from '@webui/types';
import { create } from 'zustand';

interface FeaturesChangedState {
    /** What a model switch changed in Automatic, and the model it was switched to; null once dismissed or when nothing changed. */
    changed: (FeaturesChanged & { model: string }) | null;
    /** Remembers the change a switch reported, or clears the last one when it reported none. */
    set(model: string, changed: FeaturesChanged | null | undefined): void;
    dismiss(): void;
}

export const useFeaturesChangedStore = create<FeaturesChangedState>((set) => ({
    changed: null,
    set: (model, changed) => set({ changed: changed ? { ...changed, model } : null }),
    dismiss: () => set({ changed: null }),
}));
