// Copyright(C) 2026 Advanced Micro Devices, Inc. All rights reserved.
// SPDX-License-Identifier: MIT

import AsyncStorage from '@react-native-async-storage/async-storage';
import { create } from 'zustand';

import type { CustomColors } from '@webui/utils/palette.core';

import { saveSetting } from '@/state/saveFailed';

import { DEFAULT_APPEARANCE, parseStored, type AppearancePaletteId, type AppearanceState, type SchemePreference } from './appearance';

const KEY = 'gaia.appearance';

interface AppearanceActions {
    setScheme(scheme: SchemePreference): void;
    setPalette(palette: AppearancePaletteId): void;
    /** Like the web, picking custom colors also selects the Custom palette. */
    setCustom(custom: CustomColors): void;
    setShowResources(show: boolean): void;
    setShowAnswerStats(show: boolean): void;
    /** Back to system, the default palette, the default custom pair and resource usage off. */
    reset(): void;
}

export const useAppearance = create<AppearanceState & AppearanceActions>((set) => ({
    ...DEFAULT_APPEARANCE,
    setScheme: (scheme) => set({ scheme }),
    setPalette: (palette) => set({ palette }),
    setCustom: (custom) => set({ custom, palette: 'custom' }),
    setShowResources: (showResources) => set({ showResources }),
    setShowAnswerStats: (showAnswerStats) => set({ showAnswerStats }),
    reset: () => set({ ...DEFAULT_APPEARANCE }),
}));

function persist(): void {
    saveSetting('appearance settings', () => {
        const { scheme, palette, custom, showResources, showAnswerStats } = useAppearance.getState();
        return AsyncStorage.setItem(KEY, JSON.stringify({ scheme, palette, custom, showResources, showAnswerStats }));
    });
}

useAppearance.subscribe((state, prev) => {
    if (state.scheme !== prev.scheme || state.palette !== prev.palette || state.custom !== prev.custom || state.showResources !== prev.showResources || state.showAnswerStats !== prev.showAnswerStats) persist();
});

AsyncStorage.getItem(KEY)
    .then((raw) => {
        if (raw) useAppearance.setState(parseStored(JSON.parse(raw)));
    })
    .catch((err: unknown) => {
        console.error(`Could not read the saved appearance settings; using the defaults: ${err instanceof Error ? err.message : String(err)}`);
    });
