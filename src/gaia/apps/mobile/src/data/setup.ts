// Copyright(C) 2026 Advanced Micro Devices, Inc. All rights reserved.
// SPDX-License-Identifier: MIT

import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { useCallback, useEffect, useRef, useState } from 'react';

import type {
    GaiaClient,
    GpuMemoryStatus,
    LemonadeFound,
    LemonadeTarget,
    PreflightReport,
    ProviderSummaryList,
    SetupCheck,
    SetupPlan,
    SetupRunOptions,
    SetupRunStatus,
} from '@/api/client.types';
import { SETUP_CHECK_HEADER_TIMEOUT_MS } from '@/api/constants';
import { GaiaError, GaiaNetworkError } from '@/api/errors';
import { lookForRoute } from '@/state/routeChoice';
import { downloadsActive } from '@webui/components/setup/downloadModel';
import { catalogOf, savedImage, savedVision, skipChanges, type Selection } from '@webui/components/setup/selection';

import { useGaiaClient } from './GaiaClientProvider';
import { sendOnce, type SendAsking } from './lowDisk';
import { modelMenuKeys } from './modelMenu';
import { queryKeys, requireClient, restartFailedStatus, useSystemStatus } from './queries';
import { reachPc } from './reachPc';

/** How often to re-read a running setup, as the web UI's setup screen does. */
export const SETUP_POLL_MS = 1000;
/** After this long a PC that answers, but not its setup check, is called slow. */
export const SLOW_SETUP_MS = SETUP_CHECK_HEADER_TIMEOUT_MS;
/** How often an unreachable PC is asked again. */
export const UNREACHABLE_RETRY_MS = 5_000;
/** The least time "Check again" shows as busy, so a tap is always seen. */
export const RECHECK_SHOWN_MS = 600;
/** How long to wait for an embedded model server's update; webui App.tsx UPGRADE_WAIT_MS. */
export const UPGRADE_WAIT_MS = 5 * 60_000;

/**
 * Where first-run setup stands, as webui's `SetupGate` (App.tsx).
 * `needed` is the first-run flow; `addingLocal` reopens it from Settings; `serverDown`
 * is a PC set up before whose model server isn't answering; `unknown` is a check that
 * could not be answered, which is not the same as "not set up"; `slow` says the PC itself does answer.
 */
export type SetupGateState =
    | { state: 'checking' }
    | { state: 'upgrading' }
    | { state: 'ready' }
    | { state: 'needed'; check: SetupCheck }
    | { state: 'serverDown'; modelListUnread: boolean }
    | { state: 'addingLocal' }
    | { state: 'unknown'; error: unknown; upgradeFailed: boolean; slow?: boolean };

/** The decision App.tsx makes from a check that answered. */
export function gateFromCheck(check: SetupCheck): SetupGateState {
    if (check.ready) return { state: 'ready' };
    if (check.stage === 'server' && check.initialized) {
        return { state: 'serverDown', modelListUnread: !!check.model_list_unread };
    }
    return { state: 'needed', check };
}

/** The PC itself can't be reached, as opposed to a check it answered badly or slowly. */
export function gateUnreachable(gate: SetupGateState): boolean {
    return gate.state === 'unknown' && !gate.upgradeFailed && !gate.slow && gate.error instanceof GaiaNetworkError;
}

class UpgradeFailed extends Error {}

export interface SetupCheckOptions {
    /** Only the launch check treats a refused connection as "still starting". */
    waitForStart?: boolean;
    /** Stops asking; the answer is then nobody's. */
    signal?: AbortSignal;
    sleep?: (ms: number) => Promise<void>;
    pollMs?: number;
    /** Reports the upgrade wait so the screen can say so. */
    onUpgrading?: () => void;
}

const wait = (ms: number) => new Promise<void>((resolve) => setTimeout(resolve, ms));

async function waitForEmbeddedUpgrade(client: GaiaClient, sleep: (ms: number) => Promise<void>, pollMs: number) {
    let waited = 0;
    for (;;) {
        const status = await client.getSetupStatus();
        if (status.state === 'ready') return;
        if (status.state === 'failed' || status.state === 'cancelled') {
            throw new UpgradeFailed(status.error || undefined);
        }
        if (waited >= UPGRADE_WAIT_MS) throw new GaiaError('setup.upgrading.slow');
        await sleep(pollMs);
        waited += pollMs;
    }
}

/**
 * Asks GAIA whether it is set up and says what the app should show, as webui's `checkSetup`
 * (App.tsx) does. Never throws: a check that could not be answered is `unknown`.
 */
export async function runSetupCheck(client: GaiaClient, options: SetupCheckOptions = {}): Promise<SetupGateState> {
    const sleep = options.sleep ?? wait;
    const pollMs = options.pollMs ?? SETUP_POLL_MS;
    let waited = 0;
    const startedAt = Date.now();
    try {
        let check: SetupCheck;
        for (;;) {
            const reach = await reachPc(client, { retry: options.waitForStart, signal: options.signal });
            if (!reach.answered) throw reach.error;
            try {
                check = await client.checkSetup(false, { signal: options.signal });
                break;
            } catch (err) {
                if (!(err instanceof GaiaNetworkError)) throw err;
                if (!options.waitForStart || Math.max(waited, Date.now() - startedAt) >= SLOW_SETUP_MS) {
                    const still = await reachPc(client, { signal: options.signal });
                    return { state: 'unknown', error: still.answered ? err : still.error, upgradeFailed: false, slow: still.answered };
                }
                await sleep(pollMs);
                waited += pollMs;
            }
        }
        // A new pinned embedded server is an update, not first-run setup: the models stay.
        if (!check.ready && check.stage === 'upgrade' && !options.signal?.aborted) {
            options.onUpgrading?.();
            const run = await client.getSetupStatus();
            const updating = run.upgrade_embedded && (run.state === 'running' || run.state === 'verifying');
            if (!updating) await client.startSetup(false, false, { upgradeEmbedded: true });
            await waitForEmbeddedUpgrade(client, sleep, pollMs);
            check = await client.checkSetup(false);
        }
        return gateFromCheck(check);
    } catch (err) {
        if (err instanceof UpgradeFailed) {
            const error = err.message ? err : new GaiaError('setup.upgrading.stopped');
            return { state: 'unknown', error, upgradeFailed: true };
        }
        return { state: 'unknown', error: err, upgradeFailed: false };
    }
}

/**
 * The first-run gate: checks at launch, and again on `recheck`. `open` reopens setup from Settings. `pcId` is the paired
 * PC the client talks to: when it changes, what the last PC answered is no longer shown.
 */
export function useSetupGate(pcId?: string | null) {
    const client = useGaiaClient();
    const queryClient = useQueryClient();
    const [gate, setGate] = useState<SetupGateState>({ state: 'checking' });
    const running = useRef<AbortController | null>(null);
    const [rechecking, setRechecking] = useState<AbortController | null>(null);
    const [gatePc, setGatePc] = useState(pcId);
    if (gatePc !== pcId) {
        setGatePc(pcId);
        if (gate.state !== 'ready' && gate.state !== 'checking') setGate({ state: 'checking' });
    }
    const checkedPc = useRef<{ id: string | null | undefined } | null>(null);

    const stop = useCallback(() => {
        running.current?.abort();
        running.current = null;
    }, []);

    /** One check at a time: a new one replaces the one still out. */
    const check = useCallback(
        async (asked: GaiaClient, waitForStart = false) => {
            stop();
            const run = new AbortController();
            running.current = run;
            const next = await runSetupCheck(asked, {
                waitForStart,
                signal: run.signal,
                onUpgrading: () => {
                    if (!run.signal.aborted) setGate({ state: 'upgrading' });
                },
            });
            if (run.signal.aborted) return;
            running.current = null;
            if (!gateUnreachable(next)) restartFailedStatus(queryClient);
            setGate((shown) => (gateUnreachable(shown) && gateUnreachable(next) ? shown : next));
        },
        [stop, queryClient],
    );

    /** Asks again with what is shown kept; `rechecking` is true meanwhile. */
    const recheck = useCallback(async () => {
        if (!client) return;
        const tap = new AbortController();
        setRechecking(tap);
        lookForRoute();
        await Promise.all([check(client), wait(RECHECK_SHOWN_MS)]);
        setRechecking((shown) => (shown === tap ? null : shown));
    }, [client, check]);

    // The gate starts as `checking`, so the launch check sets nothing until it has an answer.
    useEffect(() => {
        if (!client) return undefined;
        // Only the launch, or the same PC at another address, waits for a PC that is still starting; a different PC gets one plain check.
        const waitForStart = checkedPc.current === null || checkedPc.current.id === pcId;
        checkedPc.current = { id: pcId };
        void check(client, waitForStart);
        return stop;
    }, [client, pcId, check, stop]);

    // The PC answered its status after the check could not: read now what the launch check could not,
    // as webui's `onBackendBack`. Not after a failed update, which must not start another unasked.
    const { dataUpdatedAt } = useSystemStatus();
    const retryable = gate.state === 'unknown' && !gate.upgradeFailed;
    useEffect(() => {
        if (!client || !retryable || dataUpdatedAt === 0 || running.current) return;
        void check(client);
    }, [client, retryable, dataUpdatedAt, check]);

    // A status read to a PC that went silent can hang for a minute, so the PC's return is looked for here too.
    const unreachable = gateUnreachable(gate);
    useEffect(() => {
        if (!client || !unreachable) return undefined;
        const timer = setInterval(() => {
            if (!running.current) void check(client);
        }, UNREACHABLE_RETRY_MS);
        return () => clearInterval(timer);
    }, [client, unreachable, check]);

    const finish = useCallback(() => {
        stop();
        setGate({ state: 'ready' });
    }, [stop]);
    const open = useCallback(() => {
        stop();
        setGate({ state: 'addingLocal' });
    }, [stop]);
    return { gate, recheck, rechecking: rechecking !== null, finish, open };
}

/** The setup run: polled every second while it is running or verifying, or a single model is moving. */
export function useSetupStatus() {
    const client = useGaiaClient();
    return useQuery<SetupRunStatus>({
        queryKey: queryKeys.setupStatus,
        enabled: client !== null,
        queryFn: ({ signal }) => requireClient(client).getSetupStatus({ signal }),
        refetchInterval: (query) => (downloadsActive(query.state.data) ? SETUP_POLL_MS : false),
    });
}

/** What setup will use and download; `catalog` entries that are `partial` and `selected` offer a resume. */
export function useSetupPlan(enabled = true) {
    const client = useGaiaClient();
    return useQuery<SetupPlan>({
        queryKey: queryKeys.setupPlan,
        enabled: enabled && client !== null,
        queryFn: ({ signal }) => requireClient(client).getSetupPlan({ signal }),
    });
}

/** `mutate(modelId)` saves the model that reads images; null is "Chosen by GAIA". The plan it answers replaces the one shown. */
export function useChooseVisionModel() {
    const client = useGaiaClient();
    const queryClient = useQueryClient();
    return useMutation<SetupPlan, Error, string | null>({
        mutationFn: (modelId) => requireClient(client).chooseSetupVisionModel(modelId),
        onSuccess: (plan) => queryClient.setQueryData(queryKeys.setupPlan, plan),
    });
}

/** `mutate(path)` keeps GAIA's own Lemonade's models in a folder on the PC; null goes back to the default. The plan it answers replaces the one shown. */
export function useChooseModelsFolder() {
    const client = useGaiaClient();
    const queryClient = useQueryClient();
    return useMutation<SetupPlan, Error, string | null>({
        mutationFn: (path) => requireClient(client).chooseSetupModelsFolder(path),
        onSuccess: (plan) => queryClient.setQueryData(queryKeys.setupPlan, plan),
    });
}

/** This PC's hardware as setup reads it (memory, disk, GPU, NPU); a failed read stays an error for the screen to say so. */
export function useSetupPreflight() {
    const client = useGaiaClient();
    return useQuery<PreflightReport>({
        queryKey: ['setupPreflight'],
        enabled: client !== null,
        retry: false,
        queryFn: ({ signal }) => requireClient(client).getPreflight({ signal }),
    });
}

/** The GPU memory split and what each size unlocks; `settingGb` also reads the manual steps for that size. Read only. */
export function useGpuMemory(settingGb: number | null = null, enabled = true) {
    const client = useGaiaClient();
    return useQuery<GpuMemoryStatus>({
        queryKey: ['gpuMemory', settingGb],
        enabled: enabled && client !== null,
        retry: false,
        queryFn: ({ signal }) => requireClient(client).getGpuMemory(settingGb ?? undefined, { signal }),
    });
}

/** "I've done this" with a size, or "Keep {gb}" with none: records or drops the pending GPU memory change, then rereads the split. */
export function useGpuMemoryPending() {
    const client = useGaiaClient();
    const queryClient = useQueryClient();
    return useMutation<GpuMemoryStatus, Error, number | null>({
        mutationFn: (settingGb) => {
            const api = requireClient(client);
            return settingGb == null ? api.dismissGpuMemoryPending() : api.recordGpuMemoryPending(settingGb);
        },
        onSuccess: () => queryClient.invalidateQueries({ queryKey: ['gpuMemory'] }),
    });
}

/**
 * Writes the GPU memory limit (a size) or puts the old one back (null) through the PC's administrator prompt. The request stays
 * open while the PC waits for that prompt, up to 15 minutes, so a screen follows the PC's `device_prompt` events meanwhile.
 */
export function useChangeGpuMemory() {
    const client = useGaiaClient();
    const queryClient = useQueryClient();
    return useMutation<GpuMemoryStatus, Error, number | null>({
        mutationFn: (settingGb) => {
            const api = requireClient(client);
            return settingGb == null ? api.revertGpuMemory() : api.applyGpuMemory(settingGb);
        },
        onSettled: () => queryClient.invalidateQueries({ queryKey: ['gpuMemory'] }),
    });
}

/** Which model server GAIA uses; `offer` stays true until someone on the PC chooses, so it is re-read while waiting. */
export function useLemonadeTarget() {
    const client = useGaiaClient();
    return useQuery<LemonadeTarget>({
        queryKey: ['lemonadeTarget'],
        enabled: client !== null,
        retry: false,
        queryFn: ({ signal }) => requireClient(client).getLemonadeTarget({ signal }),
        refetchInterval: (query) => (query.state.data?.offer ? SETUP_POLL_MS * 3 : false),
    });
}

/** A model server the PC already runs; only asked while the PC still has to choose one. */
export function useLemonadeDetect(enabled: boolean) {
    const client = useGaiaClient();
    return useQuery<{ found: LemonadeFound | null; unchecked?: string[] }>({
        queryKey: ['lemonadeDetect'],
        enabled: enabled && client !== null,
        retry: false,
        staleTime: Infinity,
        queryFn: ({ signal }) => requireClient(client).detectLemonade({ signal }),
    });
}

/** Starts only the model server on the PC (no models); `gaiaLemonade` switches to GAIA's own. Follow it with `useSetupStatus`. */
export function useStartSetupServer() {
    const client = useGaiaClient();
    const queryClient = useQueryClient();
    return useMutation<SetupRunStatus, Error, { gaiaLemonade?: boolean } | void>({
        mutationFn: (options) =>
            requireClient(client).startSetup(false, !!options?.gaiaLemonade, { serverOnly: true }),
        onSuccess: (run) => {
            queryClient.setQueryData(queryKeys.setupStatus, run);
            void queryClient.invalidateQueries({ queryKey: queryKeys.setupStatus });
        },
    });
}

/** Stops the running setup on the PC, or one model's download with `mutate(modelId)`; finished files are kept. */
export function useCancelSetup() {
    const client = useGaiaClient();
    const queryClient = useQueryClient();
    return useMutation<{ cancelled: boolean }, Error, string | void>({
        mutationFn: (modelId) => requireClient(client).cancelSetup(modelId || undefined),
        onSettled: () => void queryClient.invalidateQueries({ queryKey: queryKeys.setupStatus }),
    });
}

/** Every provider, each `blocked` while Local only is on and `configured` once the PC has it ready. */
export function useCloudProviders(enabled = true) {
    const client = useGaiaClient();
    return useQuery<ProviderSummaryList>({
        queryKey: ['cloudProviders'],
        enabled: enabled && client !== null,
        queryFn: ({ signal }) => requireClient(client).listProviderSummaries({ signal }),
    });
}

/** `mutate({ options })` starts the setup run; the status poll then follows it. */
export function useStartSetup() {
    const client = useGaiaClient();
    const queryClient = useQueryClient();
    // Unset, `skipChatModel` repeats the last run's: a cloud run's Retry and Resume stay cloud. A new plan passes false.
    return useMutation<SetupRunStatus, Error, { options?: SetupRunOptions; skipChatModel?: boolean }>({
        mutationFn: ({ options, skipChatModel }) => {
            const last = queryClient.getQueryData<SetupRunStatus>(queryKeys.setupStatus);
            return requireClient(client).startSetup(skipChatModel ?? !!(last && !last.server_only && last.skip_chat_model), false, options);
        },
        onSuccess: (status) => {
            queryClient.setQueryData(queryKeys.setupStatus, status);
            void queryClient.invalidateQueries({ queryKey: queryKeys.setupStatus });
        },
    });
}

/**
 * llama.cpp runs on Vulkan, the GPU backend GAIA has tested, where the server's own pick or an earlier
 * saved one is another and this PC lists Vulkan. Returns whether it set it; an unreachable server is left alone.
 */
export async function applyTestedBackend(client: GaiaClient): Promise<boolean> {
    const server = await client.getModelServer();
    if (!server.reachable) return false;
    const vulkan = (server.available_backends ?? []).some((b) => b.name === 'vulkan');
    if (!vulkan || (server.preferred_backend ?? server.default_backend) === 'vulkan') return false;
    await client.setModelServerBackend('vulkan');
    return true;
}

/** `mutate()` puts llama.cpp on the tested backend before a local setup starts. */
export function useApplyTestedBackend() {
    const client = useGaiaClient();
    return useMutation<boolean, Error, void>({ mutationFn: () => applyTestedBackend(requireClient(client)) });
}

/** Deletes a model that downloaded but didn't load, then downloads it again; follow it with `useSetupStatus`. */
export function useRedownloadSetupModel(sendAsking: SendAsking = sendOnce) {
    const client = useGaiaClient();
    const queryClient = useQueryClient();
    return useMutation<SetupRunStatus | null, Error, string>({
        mutationFn: async (modelId) => {
            const c = requireClient(client);
            await c.removeSetupModel(modelId);
            let run: SetupRunStatus | null = null;
            await sendAsking(async (acknowledgeLowDisk) => {
                run = await c.downloadSetupModel(modelId, acknowledgeLowDisk);
            });
            return run;
        },
        onSuccess: (run) => {
            if (run) queryClient.setQueryData(queryKeys.setupStatus, run);
            void queryClient.invalidateQueries({ queryKey: queryKeys.setupStatus });
            void queryClient.invalidateQueries({ queryKey: queryKeys.setupPlan });
        },
    });
}

/** Reads the NPU again after a fix on the PC; the plan it answers replaces the one shown. */
export function useRecheckNpu() {
    const client = useGaiaClient();
    const queryClient = useQueryClient();
    return useMutation<SetupPlan, Error, void>({
        mutationFn: () => requireClient(client).recheckSetupNpu(),
        onSuccess: (plan) => {
            queryClient.setQueryData(queryKeys.setupPlan, plan);
            void queryClient.invalidateQueries({ queryKey: ['setupPreflight'] });
        },
    });
}

/** Raises the NPU's locked-memory limit through the PC's administrator prompt (up to 15 minutes); the plan it answers replaces the one shown. */
export function useFixNpuMemlock() {
    const client = useGaiaClient();
    const queryClient = useQueryClient();
    return useMutation<SetupPlan, Error, void>({
        mutationFn: () => requireClient(client).fixSetupNpuMemlock(),
        onSuccess: (plan) => {
            queryClient.setQueryData(queryKeys.setupPlan, plan);
            void queryClient.invalidateQueries({ queryKey: ['setupPreflight'] });
        },
    });
}

/**
 * Saves what the Customize screen ticked, in the order the web UI's setup does before it downloads:
 * the chat model (a 409 `no_fit` asks to be sent again with `acknowledgeNoFit`), the image reader, an image model already on the server, then the skip list.
 * Resolves to the plan the PC now holds.
 */
export async function saveModelChoices(
    client: GaiaClient,
    plan: SetupPlan,
    selection: Selection,
    acknowledgeNoFit: boolean,
): Promise<SetupPlan> {
    let latest = plan;
    if (selection.defaultChat && selection.defaultChat !== latest.chat_model.id) {
        latest = await client.chooseSetupChatModel(selection.defaultChat, acknowledgeNoFit);
    }
    const vision = savedVision(catalogOf(latest), selection);
    if (vision !== (latest.vision_model ?? null)) latest = await client.chooseSetupVisionModel(vision);
    const image = savedImage(latest, selection);
    if (image) await client.updateImageSettings({ model: image });
    for (const change of skipChanges(latest, selection)) {
        latest = await client.skipSetupModel(change.id, change.skipped);
    }
    return latest;
}

/** `mutate({ plan, selection, acknowledgeNoFit })` saves the choices on the PC and refreshes the plan. */
export function useSaveModelChoices() {
    const client = useGaiaClient();
    const queryClient = useQueryClient();
    return useMutation<SetupPlan, Error, { plan: SetupPlan; selection: Selection; acknowledgeNoFit: boolean }>({
        mutationFn: ({ plan, selection, acknowledgeNoFit }) =>
            saveModelChoices(requireClient(client), plan, selection, acknowledgeNoFit),
        onSuccess: (plan) => queryClient.setQueryData(queryKeys.setupPlan, plan),
    });
}

/**
 * Connects a provider that already holds a key on the PC, selects the model and starts the cloud
 * setup run, as webui's SetupScreen `connect` does. No key is sent: `wanted` is the picked model id,
 * and `wantedName` the name an error says. `keySent` skips the connect when `useSendProviderKey` just did it;
 * `skips` turns models on or off (memory and document search) before the run starts.
 */
export function useConnectCloud() {
    const client = useGaiaClient();
    const queryClient = useQueryClient();
    return useMutation<SetupRunStatus, Error, { provider: string; wanted: string | null; wantedName?: string; keySent?: boolean; skips?: { id: string; skipped: boolean }[]; allowServerChange?: boolean }>({
        mutationFn: async ({ provider, wanted, wantedName, keySent, skips = [], allowServerChange }) => {
            const api = requireClient(client);
            if (!keySent) await (allowServerChange ? api.connectProvider(provider, { allowServerChange }) : api.connectProvider(provider));
            const { models } = await api.listProviderModels(provider);
            const pick = wanted ? models.find((m) => m.id === wanted) : (models.find((m) => m.rank === 1) ?? models[0]);
            if (!pick) {
                throw wanted
                    ? new GaiaError('setup.key.modelNotOffered', { model: wantedName ?? wanted })
                    : new GaiaError('setup.key.noModels');
            }
            await api.selectModel(pick.id);
            // Saved before the run, so it and any later one leave the memory model and its backend out.
            for (const { id, skipped } of skips) queryClient.setQueryData(queryKeys.setupPlan, await api.skipSetupModel(id, skipped));
            return api.startSetup(true, false, {});
        },
        onSuccess: (status) => {
            queryClient.setQueryData(queryKeys.setupStatus, status);
            void queryClient.invalidateQueries({ queryKey: queryKeys.setupStatus });
            void queryClient.invalidateQueries({ queryKey: ['cloudProviders'] });
            void queryClient.invalidateQueries({ queryKey: modelMenuKeys.active });
        },
    });
}

/** Starts one model's download now (Retry, Resume, or one skipped); the status poll then follows it. */
export function useDownloadSetupModel() {
    const client = useGaiaClient();
    const queryClient = useQueryClient();
    return useMutation<SetupRunStatus, Error, { modelId: string; acknowledgeLowDisk?: boolean }>({
        mutationFn: ({ modelId, acknowledgeLowDisk }) => requireClient(client).downloadSetupModel(modelId, !!acknowledgeLowDisk),
        onSuccess: (status) => {
            queryClient.setQueryData(queryKeys.setupStatus, status);
            void queryClient.invalidateQueries({ queryKey: queryKeys.setupStatus });
        },
    });
}

/** Deletes a downloaded model at the user's request; the plan it answers (with `freed_gb`) replaces the cached one. */
export function useRemoveSetupModel() {
    const client = useGaiaClient();
    const queryClient = useQueryClient();
    return useMutation<SetupPlan & { freed_gb: number }, Error, { modelId: string }>({
        mutationFn: ({ modelId }) => requireClient(client).removeSetupModel(modelId),
        onSuccess: (plan) => {
            queryClient.setQueryData(queryKeys.setupPlan, plan);
            void queryClient.invalidateQueries({ queryKey: ['providerModels'] });
        },
    });
}

/** Skips one of setup's models; the new plan replaces the cached one. */
export function useSkipSetupModel() {
    const client = useGaiaClient();
    const queryClient = useQueryClient();
    return useMutation<SetupPlan, Error, { modelId: string }>({
        mutationFn: ({ modelId }) => requireClient(client).skipSetupModel(modelId, true),
        onSuccess: (plan) => queryClient.setQueryData(queryKeys.setupPlan, plan),
    });
}
