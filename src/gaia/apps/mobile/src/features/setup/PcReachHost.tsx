// Copyright(C) 2026 Advanced Micro Devices, Inc. All rights reserved.
// SPDX-License-Identifier: MIT

import { useQueryClient } from '@tanstack/react-query';
import { useEffect, useLayoutEffect, useRef } from 'react';

import { useGaiaClient, useQueryFailure, useStatusHealth, useSystemStatus } from '@/data';
import { askAgainUnanswered } from '@/data/askAgain';
import { statusUnreachable } from '@/data/statusHealth';
import { useInDemo } from '@/state/demo';
import { usePcReachStore } from '@/state/pcReach';

import { useGateReach } from './gateReach';

/** How long a read that hangs may keep the others' failures unsaid once the PC is back. */
export const CATCH_UP_MS = 10_000;

/** Publishes whether the PC can be reached, and asks again for whatever went unanswered once it can. Mount once, inside the setup gate. */
export function PcReachHost() {
    const client = useGaiaClient();
    const demo = useInDemo();
    const queryClient = useQueryClient();
    const gate = useGateReach();
    const status = useSystemStatus();
    const held = useQueryFailure(status).error;
    const lost = statusUnreachable(status.error ?? held, useStatusHealth());
    // The demo has no PC to lose, so it is never away, whatever a sample read did.
    const reach = !client || demo ? 'answered' : (gate ?? (lost ? 'unreachable' : 'answered'));
    useLayoutEffect(() => usePcReachStore.setState((s) => ({ reach, catchingUp: reach === 'answered' && s.reach === 'unreachable' })), [reach]);
    useEffect(() => () => usePcReachStore.setState({ reach: 'answered', catchingUp: false }), []);

    const last = useRef(reach);
    useEffect(() => {
        const before = last.current;
        last.current = reach;
        if (before === 'answered' || reach !== 'answered') return undefined;
        let current = true;
        const caughtUp = () => {
            if (current) usePcReachStore.setState({ catchingUp: false });
        };
        const timer = setTimeout(caughtUp, CATCH_UP_MS);
        void askAgainUnanswered(queryClient).finally(caughtUp);
        return () => {
            current = false;
            clearTimeout(timer);
        };
    }, [reach, queryClient]);
    return null;
}
