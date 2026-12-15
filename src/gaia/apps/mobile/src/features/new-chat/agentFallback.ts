// Copyright(C) 2026 Advanced Micro Devices, Inc. All rights reserved.
// SPDX-License-Identifier: MIT

import type { AgentProblem, AgentPrograms } from '@/api/client.types';

/** The agent a new chat uses when the chosen one can't start: Full-featured, once the PC says it's installed; else null. */
export function fallbackAgent(problem: AgentProblem | null, programs: AgentPrograms | undefined): 'gaiapy' | null {
    if (problem === null) return null;
    return programs?.programs.find((p) => p.id === 'gaiapy')?.installed === true ? 'gaiapy' : null;
}

/** The chosen gaiacpp when the PC can download it: its size (null when unknown); null when it can't. */
export function downloadableAgent(programs: AgentPrograms | undefined): { sizeBytes: number | null } | null {
    const program = programs?.programs.find((p) => p.id === 'gaiacpp');
    return program?.can_download ? { sizeBytes: program.size_bytes } : null;
}
