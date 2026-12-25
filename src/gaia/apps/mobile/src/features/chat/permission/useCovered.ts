// Copyright(C) 2026 Advanced Micro Devices, Inc. All rights reserved.
// SPDX-License-Identifier: MIT

import { useSyncExternalStore } from 'react';
import { AppState } from 'react-native';

import { useScreenFocused } from '@/platform/useScreenFocused';
import { useAppActivity } from '@/state/appActivity';
import { isCovered, subscribeCovers } from '@/ui/overlays/covers';
import { useSheetScope } from '@/ui/overlays/SheetHost';

const subscribeAway = (onChange: () => void) => {
    const sub = AppState.addEventListener('change', onChange);
    return () => sub.remove();
};
const isAway = () => AppState.currentState === 'background' || AppState.currentState === 'inactive';

/** Whether anything but the card's own sheets (`owner`) and its own open window (`page`) is over it. */
export function useCovered(owner: string, page: string | null): boolean {
    const scope = useSheetScope();
    const shownIn = page ?? scope;
    const layer = useSyncExternalStore(subscribeCovers, () => isCovered(shownIn, owner));
    const away = useSyncExternalStore(subscribeAway, isAway);
    // The menu slides over the app itself, under any window.
    const menu = useAppActivity((s) => s.drawerOpen) && shownIn === undefined;
    const focused = useScreenFocused();
    return layer || away || menu || !focused;
}
