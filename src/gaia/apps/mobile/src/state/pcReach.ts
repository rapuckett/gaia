// Copyright(C) 2026 Advanced Micro Devices, Inc. All rights reserved.
// SPDX-License-Identifier: MIT

import { create } from 'zustand';

/** What the app may say about reaching the PC: `unknown` until the launch check's first result, then neither claim is made. */
export type PcReach = 'answered' | 'unknown' | 'unreachable';

/**
 * Published by `PcReachHost`; screens read it to avoid blaming GAIA for a PC that isn't there.
 * `catchingUp` while a PC that is back is asked again for what it left unanswered: those reads still hold their old failure.
 */
export const usePcReachStore = create<{ reach: PcReach; catchingUp: boolean }>(() => ({ reach: 'answered', catchingUp: false }));

export function usePcReach(): PcReach {
    return usePcReachStore((s) => s.reach);
}

/** Whether something unread is still waiting for the PC rather than failed. */
export function useWaitsForPc(): boolean {
    return usePcReachStore((s) => s.reach === 'unreachable' || s.catchingUp);
}
