// Copyright(C) 2026 Advanced Micro Devices, Inc. All rights reserved.
// SPDX-License-Identifier: MIT

import { useEffect, type ReactNode } from 'react';

import { useAgentLineup, useStartScreen } from '@/data';
import { AgentRecovery } from '@/features/new-chat/AgentRecovery';

export interface ChatAgentRecoveryProps {
    onTryAgain: () => void;
    otherwise?: ReactNode;
    /** Told whether the card shows a way on that stands in for the reply's own Try again: on a PC with one agent. */
    onStandIn?: (standsIn: boolean) => void;
}

/** Under a failed reply: when the agent can't start, the same fix a new chat offers. Otherwise `otherwise`, once the check has answered. */
export function ChatAgentRecovery({ onTryAgain, otherwise = null, onStandIn }: ChatAgentRecoveryProps) {
    const { data, dataUpdatedAt, errorUpdatedAt, refetch, isError } = useStartScreen();
    const problem = data?.agent_problem ?? null;
    const standsIn = useAgentLineup(problem !== null) === 'one' && problem !== null;
    useEffect(() => {
        onStandIn?.(standsIn);
        return () => onStandIn?.(false);
    }, [onStandIn, standsIn]);
    if (!problem) return data !== undefined || isError ? <>{otherwise}</> : null;
    return (
        <AgentRecovery
            problem={problem}
            answeredAt={Math.max(dataUpdatedAt, errorUpdatedAt)}
            onRetry={() => {
                void refetch();
                onTryAgain();
            }}
        />
    );
}
