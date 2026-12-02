// Copyright(C) 2026 Advanced Micro Devices, Inc. All rights reserved.
// SPDX-License-Identifier: MIT

import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';

import type { SkillList } from '@/api/client.types';

import { useGaiaClient } from './GaiaClientProvider';
import { queryKeys, requireClient } from './queries';

/** The skills GAIA can load, and the skill folders it skipped. */
export function useSkills({ fresh = false, enabled = true }: { fresh?: boolean; enabled?: boolean } = {}) {
    const client = useGaiaClient();
    return useQuery<SkillList>({
        queryKey: queryKeys.skills,
        enabled: enabled && client !== null,
        refetchOnMount: fresh ? 'always' : true,
        queryFn: ({ signal }) => requireClient(client).listSkills({ signal }),
    });
}

/** Removes a skill the person added, then re-reads the list. */
export function useRemoveSkill() {
    const client = useGaiaClient();
    const queryClient = useQueryClient();
    return useMutation<{ removed: string }, Error, string>({
        mutationFn: (name) => requireClient(client).removeSkill(name),
        onSettled: () => queryClient.invalidateQueries({ queryKey: queryKeys.skills }),
    });
}
