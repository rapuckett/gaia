// Copyright(C) 2026 Advanced Micro Devices, Inc. All rights reserved.
// SPDX-License-Identifier: MIT

import { create } from 'zustand';

export interface RouteChoice {
    /** The paired PC's addresses are being tried now. */
    choosing: boolean;
    /** What the last finished choice on this network came to; null when none has finished. */
    last: 'chosen' | 'unreachable' | null;
}

/** Where picking the paired PC's address stands, so a screen can tell "still picking" from "nothing answered". */
export const useRouteChoiceStore = create<RouteChoice>(() => ({ choosing: false, last: null }));

/** The first choice on this network is still running, so an address that doesn't answer proves nothing yet. */
export const routeUndecided = (s: RouteChoice): boolean => s.choosing && s.last === null;

let wanted: (() => void) | null = null;

/** Who tries the paired PC's addresses again when the app asks. */
export function onRouteWanted(handler: (() => void) | null): void {
    wanted = handler;
}

/** Asks for the paired PC's addresses to be tried again; one already running answers it. */
export function lookForRoute(): void {
    wanted?.();
}
