// Copyright(C) 2026 Advanced Micro Devices, Inc. All rights reserved.
// SPDX-License-Identifier: MIT

import { create } from 'zustand';

interface AppActivityState {
    /** The message box has the cursor. */
    composerFocused: boolean;
    /** The message box holds text that was not sent. */
    composerHasText: boolean;
    /** The chat-list drawer is open over the screen. */
    drawerOpen: boolean;
    /** A notification tap or a link opened the app (or moved it) during this launch. */
    openedFromOutside: boolean;
}

/** What the person is doing right now, for the things that wait for a quiet moment (the What's new sheet). */
export const useAppActivity = create<AppActivityState>(() => ({
    composerFocused: false,
    composerHasText: false,
    drawerOpen: false,
    openedFromOutside: false,
}));

export function setAppActivity(patch: Partial<AppActivityState>): void {
    useAppActivity.setState(patch);
}
