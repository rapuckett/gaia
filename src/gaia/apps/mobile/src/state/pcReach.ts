// Copyright(C) 2026 Advanced Micro Devices, Inc. All rights reserved.
// SPDX-License-Identifier: MIT

import { create } from 'zustand';

/** What the app may say about reaching the PC: `unknown` until the launch check's first result, then neither claim is made. */
export type PcReach = 'answered' | 'unknown' | 'unreachable';

/** Published by `PcReachHost`; screens read it to avoid blaming GAIA for a PC that isn't there. */
export const usePcReachStore = create<{ reach: PcReach }>(() => ({ reach: 'answered' }));

export function usePcReach(): PcReach {
    return usePcReachStore((s) => s.reach);
}
