// Copyright(C) 2026 Advanced Micro Devices, Inc. All rights reserved.
// SPDX-License-Identifier: MIT

import { distinctLabels, shortModelName } from '@webui/utils/modelList.core';
import { useMutation, useQuery, useQueryClient, type QueryClient, type QueryKey } from '@tanstack/react-query';
import { useCallback, useSyncExternalStore } from 'react';

import type { ActiveModel, PermissionMode, ProviderModel, ProviderModelsResponse, ProviderSummary, SessionPermissions, Settings } from '@/api/client.types';
import { DOWNLOAD_POLL_MS, STATUS_POLL_MS } from '@/api/constants';
import { useFeaturesChangedStore } from '@/state/featuresChanged';
import { usePickLoadStore } from '@/state/pickLoad';

import { useGaiaClient } from './GaiaClientProvider';
import { modelKeys } from './models';
import type { SendAsking } from './lowDisk';
import { privacyKeys } from './privacy';
import { queryKeys, requireClient } from './queries';

export const modelMenuKeys = {
    active: ['activeModel'] as const,
    models: (provider: string) => ['providerModels', provider] as const,
    permissions: (sessionId: string) => ['permissions', sessionId] as const,
    retry: (cloud: string | null) => ['retryChoices', cloud] as const,
};

/** The model new messages use and whether it runs on this PC. `poll` re-reads it on the PC's status interval (foreground only), so a switch made on the PC shows. */
export function useActiveModel({ poll = false, enabled = true }: { poll?: boolean; /** False reads nothing from the PC. */ enabled?: boolean } = {}) {
    const client = useGaiaClient();
    return useQuery<ActiveModel>({
        queryKey: modelMenuKeys.active,
        enabled: client !== null && enabled,
        refetchInterval: poll ? STATUS_POLL_MS : false,
        queryFn: ({ signal }) => requireClient(client).getActiveModel({ signal }),
    });
}

/**
 * One provider's models; polled while `watching` so a download shows its progress.
 * A failure with no list yet stops the poll, so the error stays shown; reopening tries again.
 */
export function useProviderModels(provider: string | undefined, watching: boolean) {
    const client = useGaiaClient();
    return useQuery<ProviderModelsResponse>({
        queryKey: modelMenuKeys.models(provider ?? ''),
        enabled: client !== null && !!provider && watching,
        queryFn: ({ signal }) => requireClient(client).listProviderModels(provider!, { signal }),
        // Each poll would put a failed query with no data back to pending, showing "Loading" for good.
        refetchInterval: (query) =>
            watching && !(query.state.status === 'error' && query.state.data === undefined) ? DOWNLOAD_POLL_MS : false,
    });
}

/** The local models once, without polling: for a name beside a banner, not a live list. */
export function useLocalModels(enabled: boolean) {
    const client = useGaiaClient();
    return useQuery<ProviderModelsResponse>({
        queryKey: modelMenuKeys.models('local'),
        enabled: client !== null && enabled,
        queryFn: ({ signal }) => requireClient(client).listProviderModels('local', { signal }),
    });
}

/** Reads a cached query's data and follows changes to it, without registering a fetcher that a refetch could invoke. */
function useCachedData<T>(queryClient: QueryClient, queryKey: QueryKey): T | undefined {
    const subscribe = useCallback((notify: () => void) => queryClient.getQueryCache().subscribe(notify), [queryClient]);
    return useSyncExternalStore(subscribe, () => queryClient.getQueryData<T>(queryKey));
}

/** Reads a model's friendly name from lists already cached (active model, local list, any provider's list); never fetches. Falls back to the short id. */
export function useModelDisplayName(): (id: string) => string {
    const queryClient = useQueryClient();
    const active = useCachedData<ActiveModel>(queryClient, modelMenuKeys.active);
    const local = useCachedData<ProviderModelsResponse>(queryClient, modelMenuKeys.models('local'));
    return (id) => {
        const fromLocal = local?.models.find((m) => m.id === id)?.display_name;
        if (fromLocal) return fromLocal;
        const cached = queryClient.getQueriesData<ProviderModelsResponse>({ queryKey: ['providerModels'] });
        for (const [, list] of cached) {
            const found = list?.models.find((m) => m.id === id)?.display_name;
            if (found) return found;
        }
        if (active?.model === id && active.display_name) return active.display_name;
        return shortModelName(id);
    };
}

/** Switches the model: `mutate(modelId)`. */
export function useSelectModel() {
    const client = useGaiaClient();
    const queryClient = useQueryClient();
    return useMutation<ActiveModel, Error, string>({
        mutationFn: (model) => requireClient(client).selectModel(model),
        // The PC starts loading a local pick; follow it so the wait and any failure show.
        onSuccess: (active, model) => {
            useFeaturesChangedStore.getState().set(model, active.features_changed);
            if (active.remote) usePickLoadStore.getState().clear();
            else usePickLoadStore.getState().watch(requireClient(client), model);
        },
        onSettled: () => {
            void queryClient.invalidateQueries({ queryKey: modelMenuKeys.active });
            void queryClient.invalidateQueries({ queryKey: modelKeys.local });
            void queryClient.invalidateQueries({ queryKey: queryKeys.sessions });
        },
    });
}

/** Clears the custom model ID a reply failed on, only while it is still the one set: `mutate(modelId)`. */
export function useClearCustomModel() {
    const client = useGaiaClient();
    const queryClient = useQueryClient();
    return useMutation<Settings, Error, string>({
        mutationFn: (model) => requireClient(client).updateSettings({ custom_model: '', expected_custom_model: model }),
        onSuccess: (settings, model) => {
            queryClient.setQueryData(privacyKeys.settings, settings);
            // The PC starts loading the local model it went back to; follow it like a pick.
            requireClient(client)
                .getActiveModel()
                .then((active) => {
                    if (active.model && !active.remote && active.model !== model) usePickLoadStore.getState().watch(requireClient(client), active.model);
                })
                .catch((err: unknown) => console.warn('Could not read the model in use after clearing the custom model ID', err));
        },
        onSettled: () => {
            void queryClient.invalidateQueries({ queryKey: modelMenuKeys.active });
            void queryClient.invalidateQueries({ queryKey: modelKeys.local });
            void queryClient.invalidateQueries({ queryKey: queryKeys.sessions });
            void queryClient.invalidateQueries({ queryKey: queryKeys.systemStatus });
        },
    });
}

/** Starts a model's download on the PC: `mutate(modelId)`. Its progress shows in the model list. */
export function useDownloadModel(sendAsking: SendAsking) {
    const client = useGaiaClient();
    const queryClient = useQueryClient();
    return useMutation<unknown, Error, string>({
        mutationFn: (modelId) => sendAsking((acknowledgeLowDisk) => requireClient(client).downloadSetupModel(modelId, acknowledgeLowDisk)),
        onSettled: () => queryClient.invalidateQueries({ queryKey: ['providerModels'] }),
    });
}

/** The chat's permission mode and a way to change it. */
export function usePermissionMode(sessionId: string | null) {
    const client = useGaiaClient();
    const queryClient = useQueryClient();
    const query = useQuery<SessionPermissions>({
        queryKey: modelMenuKeys.permissions(sessionId ?? ''),
        enabled: client !== null && !!sessionId,
        queryFn: ({ signal }) => requireClient(client).getPermissions(sessionId!, { signal }),
    });
    const set = useMutation<SessionPermissions, Error, PermissionMode>({
        mutationFn: (mode) => requireClient(client).setPermissionMode(sessionId!, mode),
        onSuccess: (saved) => queryClient.setQueryData(modelMenuKeys.permissions(sessionId!), saved),
    });
    return { mode: query.data?.mode, commandsAsk: query.data?.commands_ask ?? null, readFailed: query.isError, set };
}

export interface RetryModel {
    id: string;
    name: string;
    sizeGb: number | null;
    /** A cloud model's place in the provider's ranking, null when unranked. */
    rank: number | null;
}

/** One connected cloud provider's ready models, ranked ones first. */
export interface RetryCloudGroup {
    provider: ProviderSummary;
    models: RetryModel[];
}

export interface RetryChoices {
    /** Ready models of every connected cloud provider, the chat's own provider first. */
    cloud: RetryCloudGroup[];
    /** Downloaded models on this PC, from every local provider. */
    local: RetryModel[];
}

const toRetryModel = (m: ProviderModel): RetryModel => ({ id: m.id, name: m.display_name || shortModelName(m.id), sizeGb: m.size_gb ?? null, rank: m.rank ?? null });

function cloudModels(providerId: string, listed: ProviderModel[]): RetryModel[] {
    const available = listed.filter((m) => m.available !== false);
    const bareAuto = `${providerId}.auto`;
    // The router's own auto entry duplicates the provider's bare auto.
    const models = available.some((m) => m.id === bareAuto) ? available.filter((m) => m.id !== `${providerId}.firerouter/auto`) : available;
    const labels = distinctLabels(models);
    return models
        .map((m) => ({ id: m.id, name: m.id === bareAuto && labels[m.id] === 'auto' ? 'Auto' : labels[m.id], sizeGb: null, rank: m.rank ?? null }))
        .sort((a, b) => (a.rank !== null && b.rank !== null ? a.rank - b.rank : a.rank !== null ? -1 : b.rank !== null ? 1 : 0));
}

/** The models "Retry with another model" offers: every connected cloud provider's, then what is downloaded on this PC. */
export function useRetryChoices(open: boolean, cloudProvider: string | null) {
    const client = useGaiaClient();
    return useQuery<RetryChoices>({
        queryKey: modelMenuKeys.retry(cloudProvider),
        enabled: client !== null && open,
        gcTime: 0,
        queryFn: async ({ signal }) => {
            const c = requireClient(client);
            const { providers: listed, lemonade_error } = await c.listProviderSummaries({ signal });
            if (lemonade_error) throw new Error(lemonade_error);
            const remote = listed
                .filter((p) => p.remote && !p.blocked && (p.id === cloudProvider || p.configured))
                .sort((a, b) => (a.id === cloudProvider ? -1 : b.id === cloudProvider ? 1 : 0));
            const local = listed.filter((p) => !p.remote && p.configured && !p.blocked);
            const [cloudLists, localLists] = await Promise.all([
                Promise.all(remote.map(async (provider) => ({ provider, list: await c.listProviderModels(provider.id, { signal }) }))),
                Promise.all(local.map((p) => c.listProviderModels(p.id, { signal }))),
            ]);
            return {
                cloud: cloudLists
                    .filter(({ list }) => !list.blocked)
                    .map(({ provider, list }) => ({ provider, models: cloudModels(provider.id, list.models) }))
                    .filter(({ models }) => models.length > 0),
                local: localLists.flatMap((l) => l.models.filter((m) => m.downloaded).map(toRetryModel)),
            };
        },
    });
}
