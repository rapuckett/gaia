// Copyright(C) 2026 Advanced Micro Devices, Inc. All rights reserved.
// SPDX-License-Identifier: MIT

import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { useState } from 'react';

import { isKeyStoreWait } from '@webui/utils/keyStore';

import type { ContextCap } from '@webui/types/contextCap';
import type { CloudPriceList, ContextChoice, GatewayFields, ProviderConnected, ProviderId, ProviderSummary, ProviderSummaryList, ThinkingChoice } from '@/api/client.types';
import { CONNECT_RETRY_MS } from '@/api/constants';
import { GaiaApiError, GaiaError } from '@/api/errors';

import { useGaiaClient } from './GaiaClientProvider';
import { modelMenuKeys } from './modelMenu';
import { modelKeys } from './models';
import { requireClient } from './queries';

export const providerKeys = {
    // Shared with setup's useCloudProviders, so a Local-only change refreshes both.
    all: ['cloudProviders'] as const,
    contextCap: (model: string | null) => ['contextCap', model] as const,
    context: (model: string) => ['contextChoice', model] as const,
    thinking: (model: string) => ['thinkingChoice', model] as const,
    prices: (provider: string) => ['cloudPrices', provider] as const,
};

export interface ProviderRow extends Omit<ProviderSummary, 'id' | 'custom' | 'host'> {
    id: ProviderId;
    /** A provider the user added on the PC; the phone can use it but never add or remove one. */
    custom?: boolean;
    /** An added provider's host, never its full address. */
    host?: string;
}

/** The PC's provider list as rows; a built-in or user-added provider, and no other id. */
export function providerRows(list: ProviderSummaryList): { providers: ProviderRow[]; lemonadeError: string | null } {
    const known: readonly string[] = ['local', 'fireworks', 'amd'];
    const providers = list.providers
        .filter((p) => known.includes(p.id) || p.custom === true)
        .map(({ custom, host, ...p }): ProviderRow => ({ ...p, ...(custom ? { custom: true } : {}), ...(host ? { host } : {}) }));
    return { providers, lemonadeError: list.lemonade_error ?? null };
}

/** Every provider with whether it is set up and whether Local only holds it off. */
export function useProviders() {
    const client = useGaiaClient();
    return useQuery({
        queryKey: providerKeys.all,
        enabled: client !== null,
        queryFn: ({ signal }) => requireClient(client).listProviderSummaries({ signal }),
        select: providerRows,
    });
}

/** The context cap, read for the model shown so the note can say whether the cap reaches it. */
export function useContextCap(model: string | null) {
    const client = useGaiaClient();
    return useQuery<ContextCap>({
        queryKey: providerKeys.contextCap(model),
        enabled: client !== null,
        queryFn: ({ signal }) => requireClient(client).getContextCap(model, { signal }),
    });
}

/** `mutate({ maxContextTokens, model })`; null removes the cap. */
export function useSetContextCap() {
    const client = useGaiaClient();
    const queryClient = useQueryClient();
    return useMutation<ContextCap, Error, { maxContextTokens: number | null; model: string | null }>({
        mutationFn: ({ maxContextTokens, model }) => requireClient(client).setContextCap(maxContextTokens, model),
        onSuccess: (cap, { model }) => {
            queryClient.setQueryData(providerKeys.contextCap(model), cap);
            void queryClient.invalidateQueries({ queryKey: ['contextChoice'] });
            void queryClient.invalidateQueries({ queryKey: modelKeys.local });
        },
    });
}

/** `pollMs` re-reads the sizes on that interval, e.g. while the model reloads. */
export function useContextChoice(model: string, enabled: boolean, pollMs?: number) {
    const client = useGaiaClient();
    return useQuery<ContextChoice>({
        queryKey: providerKeys.context(model),
        enabled: client !== null && enabled,
        refetchInterval: pollMs ?? false,
        queryFn: ({ signal }) => requireClient(client).getContextChoice(model, { signal }),
    });
}

/** `mutate({ model, ctxSize })`; a null size returns the model to Automatic. */
export function useSetContextChoice() {
    const client = useGaiaClient();
    const queryClient = useQueryClient();
    return useMutation<ContextChoice, Error, { model: string; ctxSize: number | null }>({
        mutationFn: ({ model, ctxSize }) => requireClient(client).setContextChoice(model, ctxSize),
        onSuccess: (choice, { model }) => {
            queryClient.setQueryData(providerKeys.context(model), choice);
            void queryClient.invalidateQueries({ queryKey: modelKeys.local });
        },
    });
}

export function useThinkingChoice(model: string, enabled: boolean) {
    const client = useGaiaClient();
    return useQuery<ThinkingChoice>({
        queryKey: providerKeys.thinking(model),
        enabled: client !== null && enabled,
        queryFn: ({ signal }) => requireClient(client).getThinkingChoice(model, { signal }),
    });
}

/** `mutate({ model, level })`; a null level returns the model to Automatic. */
export function useSetThinkingChoice() {
    const client = useGaiaClient();
    const queryClient = useQueryClient();
    return useMutation<ThinkingChoice, Error, { model: string; level: string | null }>({
        mutationFn: ({ model, level }) => requireClient(client).setThinkingChoice(model, level),
        onSuccess: (choice, { model }) => queryClient.setQueryData(providerKeys.thinking(model), choice),
    });
}

export function useCloudPrices(provider: string, enabled: boolean) {
    const client = useGaiaClient();
    return useQuery<CloudPriceList>({
        queryKey: providerKeys.prices(provider),
        enabled: client !== null && enabled,
        queryFn: ({ signal }) => requireClient(client).getCloudPrices(provider, { signal }),
    });
}

function useRefreshProviders() {
    const queryClient = useQueryClient();
    return () => {
        void queryClient.invalidateQueries({ queryKey: providerKeys.all });
        void queryClient.invalidateQueries({ queryKey: modelMenuKeys.active });
        void queryClient.invalidateQueries({ queryKey: ['providerModels'] });
    };
}

/**
 * Reconnects a provider with the key the PC already holds; no key leaves the phone. While the PC's OS
 * holds the key read for permission (409 `key_store_waiting`) it asks again, telling `onWaiting`, until `stopped()`.
 */
export function useReconnectProvider() {
    const client = useGaiaClient();
    const refresh = useRefreshProviders();
    return useMutation<
        ProviderConnected,
        Error,
        { provider: string; onWaiting: (detail: string) => void; stopped: () => boolean }
    >({
        mutationFn: async ({ provider, onWaiting, stopped }) => {
            const api = requireClient(client);
            for (;;) {
                try {
                    return await api.connectProvider(provider);
                } catch (err) {
                    if (!(err instanceof GaiaApiError) || !isKeyStoreWait(err.status, err.body) || stopped()) throw err;
                    onWaiting(err.detail);
                    await new Promise((resolve) => setTimeout(resolve, CONNECT_RETRY_MS));
                }
            }
        },
        onSettled: refresh,
    });
}

const MASK = '••••';

/** `text` with every copy of `secret` (as typed, and trimmed) masked. */
export function withoutSecret(text: string, secret: string): string {
    let out = text;
    for (const s of new Set([secret, secret.trim()])) if (s) out = out.split(s).join(MASK);
    return out;
}

function masksParams(params: GaiaError['params'], secret: string): GaiaError['params'] {
    return Object.fromEntries(Object.entries(params).map(([k, v]) => [k, typeof v === 'string' ? withoutSecret(v, secret) : v]));
}

/** The same failure with no copy of `secret` in its message, detail, params or body. */
export function secretFreeError(err: unknown, secret: string): unknown {
    const s = secret.trim();
    if (!s || !(err instanceof Error)) return err;
    const seen = err instanceof GaiaApiError ? `${err.message}\n${err.detail}\n${JSON.stringify(err.body)}` : err.message;
    if (!seen.includes(s)) return err;
    if (err instanceof GaiaApiError) {
        return new GaiaApiError(err.status, withoutSecret(err.detail, secret), err.messageKey, masksParams(err.params, secret));
    }
    if (err instanceof GaiaError) return new GaiaError(err.messageKey, masksParams(err.params, secret));
    return new Error(withoutSecret(err.message, secret));
}

/**
 * Sends a key typed on this phone to the PC, waiting out the PC's OS key-store prompt (409 `key_store_waiting`) as
 * Reconnect does. Not a mutation, so the key is never a mutation variable or cache entry; nothing it returns or throws
 * carries it. `gateway` (AMD) goes in the same request as the key; a gateway move waits out only a coded key-store
 * wait, and any other 409 (the PC busy or refusing the move, or a PC from before the codes) is thrown.
 */
export function useSendProviderKey() {
    const client = useGaiaClient();
    const refresh = useRefreshProviders();
    const [isPending, setPending] = useState(false);
    const send = async (
        provider: string,
        apiKey: string,
        { onWaiting, stopped, gateway }: { onWaiting: (detail: string) => void; stopped: () => boolean; gateway?: GatewayFields },
    ): Promise<ProviderConnected> => {
        const api = requireClient(client);
        const moves = !!gateway && Object.keys(gateway).length > 0;
        setPending(true);
        try {
            for (;;) {
                try {
                    const r = await api.connectProvider(provider, moves ? { apiKey, gateway } : { apiKey });
                    return r.remember_error ? { ...r, remember_error: withoutSecret(r.remember_error, apiKey) } : r;
                } catch (err) {
                    if (!(err instanceof GaiaApiError) || !isKeyStoreWait(err.status, err.body, !moves) || stopped()) throw err;
                    onWaiting(withoutSecret(err.detail, apiKey));
                    await new Promise((resolve) => setTimeout(resolve, CONNECT_RETRY_MS));
                }
            }
        } catch (err) {
            throw secretFreeError(err, apiKey);
        } finally {
            setPending(false);
            refresh();
        }
    };
    return { send, isPending };
}

/** `mutate(provider)`: clears the provider's saved key on the PC, then the list is read again. */
export function useForgetProviderKey() {
    const client = useGaiaClient();
    const refresh = useRefreshProviders();
    return useMutation<{ removed: boolean }, Error, string>({
        mutationFn: (provider) => requireClient(client).forgetProviderKey(provider),
        onSettled: refresh,
    });
}

/** After the PC's key-store unlock prompt was closed: GAIA asks once more on the PC, then the list is read again. */
export function useRetryKeyStore() {
    const client = useGaiaClient();
    const refresh = useRefreshProviders();
    return useMutation<{ retrying: boolean }, Error, void>({
        mutationFn: () => requireClient(client).retryKeyStore(),
        onSettled: refresh,
    });
}
