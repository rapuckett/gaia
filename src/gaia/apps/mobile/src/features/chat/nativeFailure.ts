// Copyright(C) 2026 Advanced Micro Devices, Inc. All rights reserved.
// SPDX-License-Identifier: MIT

import { FLAGSHIP_FAST } from '@webui/utils/agentRecovery.core';

import type { Message } from '@/api/client.types';

/** Failure causes (`done.failure`) that mean the agent itself stopped. */
const AGENT_FAILED = 'agent_failed';

/** True for the newest failed reply the Fast and light agent itself stopped on. */
export function ranOnNative(message: Message, latest: boolean, busy: boolean): boolean {
    const program = (message as { agent_program?: string | null }).agent_program ?? message.agentProgram;
    return message.failed === true && message.failure === AGENT_FAILED && program === FLAGSHIP_FAST && latest && !busy;
}
