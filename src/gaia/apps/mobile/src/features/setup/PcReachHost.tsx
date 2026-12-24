// Copyright(C) 2026 Advanced Micro Devices, Inc. All rights reserved.
// SPDX-License-Identifier: MIT

import { useQueryClient } from '@tanstack/react-query';
import { useEffect, useLayoutEffect, useRef } from 'react';

import { useGaiaClient, useQueryFailure, useStatusHealth, useSystemStatus } from '@/data';
import { askAgainUnanswered } from '@/data/askAgain';
import { statusUnreachable } from '@/data/statusHealth';
import { usePcReachStore } from '@/state/pcReach';

import { useGateReach } from './gateReach';

/** Publishes whether the PC can be reached, and asks again for whatever went unanswered once it can. Mount once, inside the setup gate. */
export function PcReachHost() {
    const client = useGaiaClient();
    const queryClient = useQueryClient();
    const gate = useGateReach();
    const status = useSystemStatus();
    const held = useQueryFailure(status).error;
    const lost = statusUnreachable(status.error ?? held, useStatusHealth());
    const reach = !client ? 'answered' : (gate ?? (lost ? 'unreachable' : 'answered'));
    useLayoutEffect(() => usePcReachStore.setState({ reach }), [reach]);
    useEffect(() => () => usePcReachStore.setState({ reach: 'answered' }), []);

    const last = useRef(reach);
    useEffect(() => {
        const before = last.current;
        last.current = reach;
        if (before !== 'answered' && reach === 'answered') askAgainUnanswered(queryClient);
    }, [reach, queryClient]);
    return null;
}
