// Copyright(C) 2026 Advanced Micro Devices, Inc. All rights reserved.
// SPDX-License-Identifier: MIT

import { useMutation, useQueries, useQuery, useQueryClient } from '@tanstack/react-query';

import type { ActiveModel, ProviderModelsResponse, RunModeId, RunModesView } from '@/api/client.types';
import { usePickLoadStore } from '@/state/pickLoad';

import { useGaiaClient } from './GaiaClientProvider';
import { modelMenuKeys } from './modelMenu';
import { modelKeys } from './models';
import type { ProviderRow } from './providers';
import { queryKeys, requireClient } from './queries';

export const runModeKeys = {
    all: ['runModes'] as const,
};

/** Local and Cloud: which is in use, each one's chat model, and what serves the other capabilities. */
export function useRunModes(enabled = true) {
    const client = useGaiaClient();
    return useQuery<RunModesView>({
        queryKey: runModeKeys.all,
        enabled: client !== null && enabled,
        queryFn: ({ signal }) => requireClient(client).getRunModes({ signal }),
    });
}

/** A Run mode write: switch to a mode, set a mode's chat model, or put it back on its default. */
export type RunModeChange = { mode: RunModeId; kind: 'select' } | { mode: RunModeId; kind: 'update'; chat: string } | { mode: RunModeId; kind: 'reset' };

/** Sends a Run mode change; a change that moves the model in use refreshes the model everywhere. */
export function useChangeRunMode() {
    const client = useGaiaClient();
    const queryClient = useQueryClient();
    return useMutation<RunModesView, Error, RunModeChange>({
        mutationFn: (change) => {
            const c = requireClient(client);
            if (change.kind === 'select') return c.selectRunMode(change.mode);
            if (change.kind === 'update') return c.updateRunMode(change.mode, change.chat);
            return c.resetRunMode(change.mode);
        },
        onSuccess: (view) => {
            queryClient.setQueryData(runModeKeys.all, view);
            const before = queryClient.getQueryData<ActiveModel>(modelMenuKeys.active)?.model;
            const now = view.modes.find((m) => m.id === view.active)?.chat.model;
            // The PC starts loading a local pick; follow it so the wait and any failure show.
            if (now && now !== before) {
                if (view.active === 'cloud') usePickLoadStore.getState().clear();
                else usePickLoadStore.getState().watch(requireClient(client), now);
            }
        },
        onSettled: () => {
            void queryClient.invalidateQueries({ queryKey: modelMenuKeys.active });
            void queryClient.invalidateQueries({ queryKey: modelKeys.local });
            void queryClient.invalidateQueries({ queryKey: queryKeys.sessions });
        },
    });
}

export interface ProviderList {
    provider: ProviderRow;
    data?: ProviderModelsResponse;
    error: Error | null;
}

/** The model lists of every provider that can be listed (set up, not held off by Local only), read once; shared with the run mode menu's lists. */
export function useProviderLists(providers: ProviderRow[] | undefined): ProviderList[] {
    const client = useGaiaClient();
    const listed = (providers ?? []).filter((p) => p.configured && !p.blocked);
    return useQueries({
        queries: listed.map((p) => ({
            queryKey: modelMenuKeys.models(p.id),
            enabled: client !== null,
            queryFn: ({ signal }: { signal: AbortSignal }) => requireClient(client).listProviderModels(p.id, { signal }),
        })),
        combine: (results) => results.map((r, i) => ({ provider: listed[i]!, data: r.data, error: r.error })),
    });
}
