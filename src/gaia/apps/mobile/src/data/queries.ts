// Copyright(C) 2026 Advanced Micro Devices, Inc. All rights reserved.
// SPDX-License-Identifier: MIT

import { useEffect, useMemo, useState, useSyncExternalStore } from 'react';

import { useQuery, useQueryClient, type Query, type QueryClient, type UseQueryResult } from '@tanstack/react-query';

import type { StartScreen } from '@webui/types';
import type { LibraryDoc } from '@webui/utils/citations';

import type {
    ConnectorList,
    DocumentListResponse,
    GaiaClient,
    MessageList,
    ResourceUsage,
    Session,
    SessionList,
    SessionSearchResponse,
    SystemStatus,
} from '@/api/client.types';
import { CHATS_POLL_MS, CONNECTOR_POLL_MS, RESOURCE_RETRY_MS, SEARCH_DEBOUNCE_MS, STATUS_IDLE_POLL_MS, STATUS_POLL_MS, STATUS_REQUEST_TIMEOUT_MS } from '@/api/constants';
import { GaiaConfigError } from '@/api/errors';

import { useConnectionStore } from '@/state/connection';
import { markPcReached } from '@/state/pcLastReached';

import { useGaiaClient } from './GaiaClientProvider';
import { classifyStatusError, createStatusHealth, type StatusHealth, type StatusHealthTracker } from './statusHealth';

/** True for a query whose first fetch failed and that has no data; React Query 5 puts it back to `pending` on every refetch. */
export function failedWithoutData(query: Pick<Query, 'state'>): boolean {
    return query.state.data === undefined && (query.state.status === 'error' || query.state.errorUpdateCount > 0);
}

/**
 * Whether the query has failed with no data, held through refetches that reset it to `pending`,
 * and the error that failed it. A screen tests `failed` before its loading state.
 */
export function useQueryFailure(query: UseQueryResult<unknown>): { failed: boolean; error: unknown } {
    const [lastError, setLastError] = useState<unknown>(null);
    // A query that never failed is another PC's, started fresh when the phone moved to it.
    const next = query.data !== undefined || query.errorUpdateCount === 0 ? null : (query.error ?? lastError);
    if (next !== lastError) setLastError(next);
    const failed = query.data === undefined && (query.isError || query.errorUpdateCount > 0);
    return { failed, error: next };
}

export const queryKeys = {
    sessions: ['sessions'] as const,
    session: (sessionId: string) => ['session', sessionId] as const,
    sessionSearch: (query: string, includeAutomated: boolean) => ['sessionSearch', query, includeAutomated] as const,
    capabilities: (sessionId: string) => ['capabilities', sessionId] as const,
    skills: ['skills'] as const,
    messages: (sessionId: string) => ['messages', sessionId] as const,
    systemStatus: ['systemStatus'] as const,
    resourceUsage: ['resourceUsage'] as const,
    startScreen: ['startScreen'] as const,
    setupStatus: ['setupStatus'] as const,
    setupPlan: ['setupPlan'] as const,
    agentMcps: ['agentMcps'] as const,
    agents: ['agents'] as const,
    connectorActivations: (connectorId: string) => ['connectorActivations', connectorId] as const,
    connectorGrants: (connectorId: string) => ['connectorGrants', connectorId] as const,
    connectors: ['connectors'] as const,
    documents: ['documents'] as const,
    voice: ['voice'] as const,
    voiceStatus: (lang: string) => ['voice', 'status', lang] as const,
    voiceSettings: ['voice', 'settings'] as const,
};

export function requireClient(client: GaiaClient | null): GaiaClient {
    if (!client) throw new GaiaConfigError('mobileApp.error.noConnection');
    return client;
}

// An empty reply is the PC's real list (its last chat was deleted); a failed read keeps the list shown.
export function useSessions() {
    const client = useGaiaClient();
    return useQuery<SessionList>({
        queryKey: queryKeys.sessions,
        enabled: client !== null,
        queryFn: ({ signal }) => requireClient(client).listSessions({ signal }),
        refetchInterval: (query) => (failedWithoutData(query) ? false : CHATS_POLL_MS),
    });
}

/**
 * Chats whose title or messages match `q`, read 200 ms after the last keystroke.
 * `settled` is false while the typed text is ahead of the answer, and a superseded request is aborted.
 */
export function useSessionSearch(q: string, includeAutomated: boolean) {
    const client = useGaiaClient();
    const text = q.trim();
    const [typed, setDebounced] = useState(text);
    const debounced = text ? typed : '';
    useEffect(() => {
        if (!text) return;
        const timer = setTimeout(() => setDebounced(text), SEARCH_DEBOUNCE_MS);
        return () => clearTimeout(timer);
    }, [text]);
    const query = useQuery<SessionSearchResponse>({
        queryKey: queryKeys.sessionSearch(debounced, includeAutomated),
        enabled: client !== null && debounced !== '',
        queryFn: ({ signal }) => requireClient(client).searchSessions(debounced, includeAutomated, { signal }),
        gcTime: 0,
        retry: false,
    });
    const settled = text !== '' && debounced === text && !query.isFetching;
    return { ...query, query: debounced, settled };
}

export function useSession(sessionId: string) {
    const client = useGaiaClient();
    return useQuery<Session>({
        queryKey: queryKeys.session(sessionId),
        enabled: client !== null,
        queryFn: ({ signal }) => requireClient(client).getSession(sessionId, { signal }),
    });
}

export function useMessages(sessionId: string) {
    const client = useGaiaClient();
    return useQuery<MessageList>({
        queryKey: queryKeys.messages(sessionId),
        enabled: client !== null,
        queryFn: ({ signal }) => requireClient(client).getMessages(sessionId, { signal }),
    });
}

/** This PC's resource use, re-read at the interval the backend asks for while `enabled`. */
export function useResourceUsage(enabled: boolean, { focused = true }: { focused?: boolean } = {}) {
    const client = useGaiaClient();
    return useQuery<ResourceUsage>({
        queryKey: queryKeys.resourceUsage,
        enabled: enabled && client !== null,
        queryFn: ({ signal }) => requireClient(client).getResourceUsage({ signal }),
        refetchInterval: (query) => (focused ? (query.state.data?.interval_ms ?? RESOURCE_RETRY_MS) : false),
        retry: false,
    });
}

/**
 * GAIA is still running its start-up tasks; hold sending until they finish.
 * The rule of webui's `isStarting` (services/statusPoll.ts), which this app can't import.
 */
export function isStarting(status: SystemStatus | null | undefined): boolean {
    if (status?.init_state !== 'initializing') return false;
    if (!status.init_tasks) return true;
    return status.init_tasks.some((t) => t.status === 'pending' || t.status === 'running');
}

/** The model is loading a new chat's prompt; sending still works and waits for it on the PC. */
export function isWarmingUp(status: SystemStatus | null | undefined): boolean {
    return status?.warm_up?.state === 'warming';
}

/** Anything the connection banner reports as in progress or recoverable, so it clears by itself. */
function needsWatching(status: SystemStatus | undefined, failed: boolean): boolean {
    if (failed || isStarting(status) || isWarmingUp(status)) return true;
    const download = status?.download_progress?.state;
    return download === 'downloading' || download === 'starting' || status?.lemonade_running === false;
}

/** Fast while the status is in progress or failed, slow when healthy. */
export function statusPollMs(status: SystemStatus | undefined, failed: boolean): number {
    return needsWatching(status, failed) ? STATUS_POLL_MS : STATUS_IDLE_POLL_MS;
}

/**
 * What the PC runs and whether it's ready: `default_model_name` is this PC's
 * model, `model_loaded` the one in memory. Re-read while it is starting or
 * warming up, so a screen waiting on it moves on by itself, and slowly when healthy.
 */
export function useSystemStatus() {
    const client = useGaiaClient();
    const tracker = statusHealthFor(useQueryClient());
    return useQuery<SystemStatus>({
        queryKey: queryKeys.systemStatus,
        enabled: client !== null,
        queryFn: ({ signal }) => fetchStatus(requireClient(client), signal, tracker),
        // `errorUpdateCount` never resets, so it can't say the latest read failed once one has succeeded.
        refetchInterval: (q) => statusPollMs(q.state.data, q.state.status === 'error' || failedWithoutData(q)),
    });
}

/** Whether the PC answers its status late (`slow`) or has stopped answering (`lost`); read beside `useSystemStatus`. */
export function useStatusHealth(): StatusHealth {
    const tracker = statusHealthFor(useQueryClient());
    return useSyncExternalStore(tracker.subscribe, tracker.get);
}

/** A message got no start from GAIA in time: show the slow banner at once. */
export function markBackendStalled(queryClient: QueryClient): void {
    statusHealthFor(queryClient).stall();
}

/** A send got its start: the stall is over. */
export function clearBackendStalled(queryClient: QueryClient): void {
    statusHealthFor(queryClient).unstall();
}

/** The paired PC changed: the new one starts with a clean slow/lost record. */
export function resetBackendHealth(queryClient: QueryClient): void {
    statusHealthFor(queryClient).reset();
}

/** The PC has just answered: a status read that failed before that must not still say it's unreachable. */
export function restartFailedStatus(queryClient: QueryClient): void {
    const status = queryClient.getQueryState(queryKeys.systemStatus);
    if (!status || (status.error === null && status.fetchFailureCount === 0)) return;
    resetBackendHealth(queryClient);
    void queryClient.resetQueries({ queryKey: queryKeys.systemStatus });
}

const statusHealthByClient = new WeakMap<QueryClient, StatusHealthTracker>();

/** One tracker per query client, so every screen reading the status sees the same streak. */
function statusHealthFor(queryClient: QueryClient): StatusHealthTracker {
    let tracker = statusHealthByClient.get(queryClient);
    if (!tracker) {
        tracker = createStatusHealth();
        statusHealthByClient.set(queryClient, tracker);
    }
    return tracker;
}

/** The status request with webui's timeout, recording how it ended. */
export async function fetchStatus(client: GaiaClient, signal: AbortSignal, tracker: StatusHealthTracker): Promise<SystemStatus> {
    const limit = new AbortController();
    let timedOut = false;
    const timer = setTimeout(() => {
        timedOut = true;
        limit.abort();
    }, STATUS_REQUEST_TIMEOUT_MS);
    const cancel = () => limit.abort();
    signal.addEventListener('abort', cancel);
    try {
        const pcId = useConnectionStore.getState().connection?.pcId;
        const status = await client.getSystemStatus({ signal: limit.signal });
        tracker.record('ok');
        markPcReached(pcId);
        return status;
    } catch (error) {
        if (!timedOut && signal.aborted) throw error;
        tracker.record(classifyStatusError(error, timedOut));
        throw error;
    } finally {
        clearTimeout(timer);
        signal.removeEventListener('abort', cancel);
    }
}

/** The new-chat screen's cards and working folder; refetch it to ask again while the assistant is down. */
export function useStartScreen({ enabled = true }: { enabled?: boolean } = {}) {
    const client = useGaiaClient();
    return useQuery<StartScreen>({
        queryKey: queryKeys.startScreen,
        enabled: enabled && client !== null,
        queryFn: ({ signal }) => requireClient(client).getStartScreen({ signal }),
    });
}

/** The PC's connectors, re-read every few seconds until `done` says the account a reply waits on is connected. */
export function useConnectorWatch(enabled: boolean, done: (list: ConnectorList | undefined) => boolean) {
    const client = useGaiaClient();
    return useQuery<ConnectorList>({
        queryKey: queryKeys.connectors,
        enabled: enabled && client !== null,
        queryFn: ({ signal }) => requireClient(client).listConnectors({ signal }),
        refetchInterval: (query) => (done(query.state.data) ? false : CONNECTOR_POLL_MS),
    });
}

const LIBRARY_DOCS_STALE_MS = 60_000;

/** The library as chat answers cite it; shares the documents query's cache and doesn't refetch per bubble. */
export function useLibraryDocs(): LibraryDoc[] {
    const client = useGaiaClient();
    const { data } = useQuery<DocumentListResponse>({
        queryKey: queryKeys.documents,
        enabled: client !== null,
        staleTime: LIBRARY_DOCS_STALE_MS,
        queryFn: ({ signal }) => requireClient(client).listDocuments({ signal }),
    });
    return useMemo(() => (data?.documents ?? []).map((d) => ({ id: d.id, filename: d.filename, filepath: d.filepath })), [data]);
}

/** The library's documents, to offer for a new chat. */
export function useDocuments() {
    const client = useGaiaClient();
    return useQuery<DocumentListResponse>({
        queryKey: queryKeys.documents,
        enabled: client !== null,
        queryFn: ({ signal }) => requireClient(client).listDocuments({ signal }),
    });
}
