// Copyright(C) 2026 Advanced Micro Devices, Inc. All rights reserved.
// SPDX-License-Identifier: MIT

import { useState } from 'react';

import { useAgentLineup, useAgentLineupFailed, useStartScreen } from '@/data';

/**
 * Whether the card for an agent that can't start belongs under a failed reply. It waits until the PC has said which agents
 * it has (or wouldn't), so the card arrives with its final buttons. With `enabled` false nothing is asked.
 */
export function useAgentCard(enabled: boolean) {
    const { data, dataUpdatedAt, errorUpdatedAt, refetch, isError } = useStartScreen({ enabled });
    const problem = enabled ? (data?.agent_problem ?? null) : null;
    const lineup = useAgentLineup(problem !== null);
    const failed = useAgentLineupFailed();
    const known = problem !== null && (lineup !== 'unknown' || failed);
    // Latched: asking the PC again must not take the card away while it waits.
    const [settled, setSettled] = useState(false);
    if (known && !settled) setSettled(true);
    return {
        problem,
        card: known || settled ? problem : null,
        lineup,
        /** The start screen has answered, so a missing problem means there is none. */
        answered: enabled && (data !== undefined || isError),
        answeredAt: Math.max(dataUpdatedAt, errorUpdatedAt),
        refetch,
    };
}
