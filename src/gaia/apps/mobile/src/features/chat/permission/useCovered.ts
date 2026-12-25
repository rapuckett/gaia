// Copyright(C) 2026 Advanced Micro Devices, Inc. All rights reserved.
// SPDX-License-Identifier: MIT

import { useSyncExternalStore } from 'react';

import { useSystemCover } from '@/platform/systemPanels';
import { useScreenFocused } from '@/platform/useScreenFocused';
import { useAppActivity } from '@/state/appActivity';
import { isCovered, subscribeCovers } from '@/ui/overlays/covers';
import { useSheetScope } from '@/ui/overlays/SheetHost';

/**
 * Whether anything but the card's own sheets (`owner`) and its own open window (`page`) is over it. `panel`: one of the phone's own.
 * What must be seen has to be seen again after each new `times`: one of the phone's panels opened, or the app was left.
 */
export function useCovered(owner: string, page: string | null): { covered: boolean; panel: boolean; times: number } {
    const scope = useSheetScope();
    const shownIn = page ?? scope;
    const layer = useSyncExternalStore(subscribeCovers, () => isCovered(shownIn, owner));
    const { panel, away, times } = useSystemCover();
    // The menu slides over the app itself, under any window.
    const menu = useAppActivity((s) => s.drawerOpen) && shownIn === undefined;
    const focused = useScreenFocused();
    return { covered: layer || panel || away || menu || !focused, panel, times };
}
