// Copyright(C) 2026 Advanced Micro Devices, Inc. All rights reserved.
// SPDX-License-Identifier: MIT

import { useQueryClient } from '@tanstack/react-query';
import { useEffect, useRef, useState } from 'react';

import { RECHECK_SHOWN_MS, useGaiaClient } from '@/data';
import { queryKeys } from '@/data/queries';
import { REACH_LIMIT_MS, reachPc } from '@/data/reachPc';
import { useGateRecheck } from '@/features/setup/gateRecheck';
import { lookForRoute } from '@/state/routeChoice';

import type { Banner } from './pickBanner';

const wait = (ms: number) => new Promise<void>((resolve) => setTimeout(resolve, ms));

/**
 * A banner's "Check again": reads the PC's status anew. `checking` holds for the banner that was tapped only, at least
 * RECHECK_SHOWN_MS so the tap is seen, and at most REACH_LIMIT_MS, because a status read to a silent PC can hang for a minute.
 */
export function useCheckAgain(banner: Banner['id'] | undefined, refetch: () => unknown): { checking: boolean; checkAgain: () => void } {
    const client = useGaiaClient();
    const queryClient = useQueryClient();
    const recheckGate = useGateRecheck();
    const [asked, setAsked] = useState<{ banner: Banner['id'] | undefined } | null>(null);
    const running = useRef<AbortController | null>(null);
    useEffect(() => () => running.current?.abort(), []);

    const ask = async (signal: AbortSignal) => {
        if (client && banner === 'unreachable') {
            const reach = await reachPc(client, { signal });
            if (signal.aborted || !reach.answered) return;
            // The read sent while the PC was silent may still hang, and refetch would only join it.
            await queryClient.cancelQueries({ queryKey: queryKeys.systemStatus });
        }
        await refetch();
    };
    const checkAgain = async () => {
        running.current?.abort();
        const run = new AbortController();
        running.current = run;
        const mine = { banner };
        setAsked(mine);
        lookForRoute();
        await Promise.all([Promise.race([Promise.all([ask(run.signal), recheckGate?.()]), wait(REACH_LIMIT_MS)]), wait(RECHECK_SHOWN_MS)]);
        setAsked((shown) => (shown === mine ? null : shown));
    };
    return { checking: asked !== null && asked.banner === banner, checkAgain: () => void checkAgain() };
}
