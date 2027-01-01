// Copyright(C) 2026 Advanced Micro Devices, Inc. All rights reserved.
// SPDX-License-Identifier: MIT

import { useAgentPrograms } from './agentPrograms';
import { useSettings } from './privacy';

/** Which agents a PC has changes only with its GAIA version, and a fresh listing makes the PC ask the download server. */
const LINEUP_STALE_MS = 10 * 60_000;

/**
 * How many agents the PC lists: `two` on an older GAIA (gaiapy beside gaiacpp), `one` since gaiacpp became the only one.
 * `unknown` while the listing loads, fails or is refused. With `ask` false only a listing already read counts.
 */
export function useAgentLineup(ask = true): 'unknown' | 'one' | 'two' {
    const listing = useAgentPrograms({ enabled: ask, staleTime: LINEUP_STALE_MS }).data;
    if (!listing) return 'unknown';
    return listing.programs.some((p) => p.id === 'gaiapy') ? 'two' : 'one';
}

/** True only when the PC is known to offer a choice of agents. */
export function useHasAgentChoice(ask = true): boolean {
    return useAgentLineup(ask) === 'two';
}

/** True on an older PC that runs Fast and light beside Full-featured, where it does less; false while unknown, and on a PC with one agent. */
export function useIsFastAgent(): boolean {
    const fast = useSettings().data?.flagship_agent === 'gaiacpp';
    return useHasAgentChoice(fast) && fast;
}
