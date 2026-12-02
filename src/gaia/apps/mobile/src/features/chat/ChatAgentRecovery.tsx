// Copyright(C) 2026 Advanced Micro Devices, Inc. All rights reserved.
// SPDX-License-Identifier: MIT

import type { ReactNode } from 'react';

import { useStartScreen } from '@/data';
import { AgentRecovery } from '@/features/new-chat/AgentRecovery';

/** Under a failed reply: when the chosen agent can't start, the same two fixes a new chat offers. Otherwise `otherwise`, once the check has answered. */
export function ChatAgentRecovery({ onTryAgain, otherwise = null }: { onTryAgain: () => void; otherwise?: ReactNode}) {
    const { data, dataUpdatedAt, refetch, isError } = useStartScreen();
    const problem = data?.agent_problem ?? null;
    if (!problem) return data !== undefined || isError ? <>{otherwise}</> : null;
    return (
        <AgentRecovery
            problem={problem}
            answeredAt={dataUpdatedAt}
            onRetry={() => {
                void refetch();
                onTryAgain();
            }}
        />
    );
}
