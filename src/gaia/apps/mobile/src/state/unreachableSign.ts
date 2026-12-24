// Copyright(C) 2026 Advanced Micro Devices, Inc. All rights reserved.
// SPDX-License-Identifier: MIT

import { create } from 'zustand';

interface UnreachableSign {
    /** The warning sign is in the headers. */
    shown: boolean;
    /** Its details sheet is up. */
    open: boolean;
}

/** One sign and one sheet for the whole app, so every header shows the same thing. `UnreachableHost` decides when. */
export const useUnreachableSignStore = create<UnreachableSign>(() => ({ shown: false, open: false }));
