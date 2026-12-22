// Copyright(C) 2026 Advanced Micro Devices, Inc. All rights reserved.
// SPDX-License-Identifier: MIT

import type {
    OfflineDownloadEvent,
    OfflineDownloadNotice,
    OfflineDownloadState,
    OfflineEngineNative,
    OfflineModelStatus,
    OfflineRunRecord,
    OfflineSmokeRequest,
    OfflineSuspectedCrash,
    OfflineTelemetry,
} from '../../optional-modules/gaia-offline-engine';
import type { NotifyAnswer, OfflineNotifier } from '../features/offline/downloadNotify';
import { OFFLINE_MODEL_KEYS, OFFLINE_MODELS, type OfflineModelKey } from '../features/offline/modelFiles';
import { OFFLINE_SYSTEM_PROMPT } from '../features/offline/offlineSystemPrompt.gen';

type Fn = (...args: never[]) => unknown;

// Jest wraps each method so a test can check its calls; the dev gallery runs the same fake, where there is no jest.
function spy<F extends Fn>(impl: F): jest.MockedFunction<F> {
    return (typeof jest === 'undefined' ? impl : jest.fn(impl)) as jest.MockedFunction<F>;
}

const TELEMETRY: OfflineTelemetry = {
    footprintBytes: 1_000_000_000,
    peakFootprintBytes: 4_600_000_000,
    availableBytes: 2_000_000_000,
    thermalState: 1,
    batteryLevel: 0.8,
    batteryState: 'unplugged',
    lowPower: false,
};

const DOCUMENTS = '/var/mobile/Containers/Data/Application/APP/Documents/OfflineModels';

export const READY_FOLDER: OfflineModelStatus = {
    path: `${DOCUMENTS}/Qwen4-35B-A3B-NVFP4`,
    exists: true,
    hasConfig: true,
    hasTokenizer: true,
    hasChatTemplate: true,
    shards: 26,
    ggufs: 0,
    bytes: 46_900_000_000,
};

/** The Small model's folder: one GGUF and nothing else. */
export const READY_SMALL_FOLDER: OfflineModelStatus = {
    path: `${DOCUMENTS}/${OFFLINE_MODELS.small.folder}`,
    exists: true,
    hasConfig: false,
    hasTokenizer: false,
    hasChatTemplate: false,
    shards: 0,
    ggufs: 1,
    bytes: 1_339_752_704,
};

export function runRecord(runId: string, patch: Partial<OfflineRunRecord> = {}): OfflineRunRecord {
    return {
        runId,
        kind: 'chat',
        model: 'qwen4-35b-a3b',
        startedAt: '2026-12-13T16:00:00Z',
        ok: true,
        error: null,
        stopped: false,
        ttftSeconds: 2.5,
        totalSeconds: 20,
        loadSeconds: 13,
        prefillSeconds: 2.4,
        prefillTokensPerSecond: 11.9,
        decodeSeconds: 18,
        decodeTokensPerSecond: 6,
        generated: 108,
        promptTokens: 29,
        contextTokens: 137,
        runPeakFootprintBytes: 4_617_089_843,
        minAvailableBytes: 1_500_000_000,
        start: TELEMETRY,
        end: TELEMETRY,
        settings: {},
        systemPrompt: { sha256: OFFLINE_SYSTEM_PROMPT.sha256, tokens: OFFLINE_SYSTEM_PROMPT.tokens['qwen4-35b-a3b'] },
        ...patch,
    };
}

/** The files a model's download counts: the plan's, or one GGUF while the Small pin is empty. */
function fileTotals(key: OfflineModelKey): { files: number; copies: number } {
    const plan = OFFLINE_MODELS[key].plan;
    return plan ? { files: plan.files.length, copies: plan.copies.length } : { files: 1, copies: 0 };
}

/** A download of a model (the Large one unless told) in `phase`, with the plan's totals; `patch` sets the rest. */
export function downloadState(phase: OfflineDownloadState['phase'], patch: Partial<OfflineDownloadState> = {}, key: OfflineModelKey = 'large'): OfflineDownloadState {
    const none = phase === 'none';
    const bytes = OFFLINE_MODELS[key].bytes;
    const { files, copies } = fileTotals(key);
    return {
        phase,
        receivedBytes: phase === 'ready' ? bytes : 0,
        totalBytes: none ? 0 : bytes,
        fileCount: none ? 0 : files + copies,
        filesDone: phase === 'ready' ? files : 0,
        checked: 0,
        error: null,
        refetching: null,
        ...patch,
    };
}

/** Room for the model and its 2 GB margin, with plenty to spare. */
export const ROOMY_FREE = 120_000_000_000;

/** Answers the notification question as `answer` says, the first ask included; `asks` counts the asks. */
export function fakeNotifier(answer: NotifyAnswer | null = { state: 'granted' }): OfflineNotifier & { asks: () => number } {
    let asks = 0;
    return {
        read: async () => answer,
        ask: async () => {
            asks += 1;
            return answer ?? { state: 'off' };
        },
        asks: () => asks,
    };
}

type PieceListener = (event: { runId: string; text: string }) => void;
type DownloadListener = (event: OfflineDownloadEvent) => void;

export interface FakeOfflineEngineOptions {
    /** Where the Large model's download stands; ready unless a test says otherwise. */
    download?: OfflineDownloadState;
    /** Where the Small model's download stands; ready unless a test says otherwise. */
    smallDownload?: OfflineDownloadState;
    free?: number;
    /** Installed memory; an 8 GB phone unless a test says otherwise. */
    physical?: number;
    /** os_proc_available_memory; 5 GB unless a test says otherwise. */
    available?: number;
    /** runs.jsonl's file URL; null (the default) until a run wrote to it. */
    runLog?: string | null;
    /** The Large model's folder Finder copied into Documents; null (the default) when there is none. */
    copied?: string | null;
    /** The same for the Small model. */
    smallCopied?: string | null;
    /** The launch's smoke request; null (the default) on an ordinary launch. */
    smoke?: OfflineSmokeRequest | null;
    /** runs.jsonl's newest entry is a suspected crash in this step; null (the default) when it isn't. */
    crash?: OfflineSuspectedCrash | null;
}

/**
 * A stand-in for the native engine: `chat` waits until the test calls `finish` (or `fail`), and `emit` streams a piece
 * the way the engine does, with the run id the store passed. `setDownload` moves the download as the native events do.
 */
export function fakeOfflineEngine(folder: OfflineModelStatus = READY_FOLDER, options: FakeOfflineEngineOptions = {}) {
    const listeners = new Set<PieceListener>();
    const downloadListeners = new Set<DownloadListener>();
    const downloads: Record<OfflineModelKey, OfflineDownloadState> = {
        small: options.smallDownload ?? downloadState('ready', {}, 'small'),
        large: options.download ?? downloadState('ready'),
    };
    const copies: Record<OfflineModelKey, string | null> = { small: options.smallCopied ?? null, large: options.copied ?? null };
    let free = options.free ?? ROOMY_FREE;
    const keyOf = (folder: string): OfflineModelKey => {
        const key = OFFLINE_MODEL_KEYS.find((k) => OFFLINE_MODELS[k].folder === folder);
        if (!key) throw new Error(`The fake engine knows no model folder ${folder}.`);
        return key;
    };
    // As the native downloader: each download keeps the notice it started with, and posts it when a run ends ready or stopped.
    const notices: Record<OfflineModelKey, OfflineDownloadNotice | null> = { small: null, large: null };
    const posted: { title: string; body: string }[] = [];
    const setDownload = (next: OfflineDownloadState, key: OfflineModelKey = 'large') => {
        const running = downloads[key].phase === 'downloading' || downloads[key].phase === 'checking';
        downloads[key] = next;
        const notice = notices[key];
        if (running && notice && next.phase === 'ready') posted.push({ title: notice.readyTitle, body: notice.readyBody });
        if (running && notice && next.phase === 'stopped') posted.push({ title: notice.failedTitle, body: notice.failedBody });
        downloadListeners.forEach((l) => l({ ...next, model: OFFLINE_MODELS[key].folder }));
    };
    let pending: { runId: string; resolve: (r: OfflineRunRecord) => void; reject: (e: Error) => void } | null = null;
    const native = {
        defaultModelFolder: spy((model: string) => `${DOCUMENTS}/${model}`),
        modelStatus: spy((path: string) => ({ ...(path.endsWith(OFFLINE_MODELS.small.folder) ? READY_SMALL_FOLDER : folder), path })),
        physicalMemory: spy(() => options.physical ?? 8 * 1024 ** 3),
        telemetry: spy(() => ({ ...TELEMETRY, availableBytes: options.available ?? 5_000_000_000 })),
        runLogPath: spy(() => '/var/mobile/Containers/Data/Application/APP/Library/Application Support/GaiaOfflineEngine/runs.jsonl'),
        runLogUrl: spy(() => options.runLog ?? null),
        lastCrash: spy(() => options.crash ?? null),
        load: spy(async (_options: { model?: string; modelDir: string }) => ({ model: 'qwen4-35b-a3b' as const, loadSeconds: 13, before: TELEMETRY, after: TELEMETRY })),
        chat: spy(
            (runId: string) =>
                new Promise<OfflineRunRecord>((resolve, reject) => {
                    pending = { runId, resolve, reject };
                }),
        ),
        stop: spy(() => undefined),
        reset: spy(async () => undefined),
        close: spy(async () => undefined),
        greedyCheck: spy(async (o: { runId: string }) => runRecord(o.runId, { kind: 'greedy', ttftSeconds: null, ids: [1, 2] })),
        freeSpace: spy(() => free),
        downloadState: spy((model: string) => downloads[keyOf(model)]),
        startDownload: spy(async (model: string, _plan?: unknown, notice?: OfflineDownloadNotice) => {
            const key = keyOf(model);
            if (notice) notices[key] = notice;
            setDownload(downloadState('downloading', { receivedBytes: downloads[key].receivedBytes, filesDone: downloads[key].filesDone }, key), key);
        }),
        pauseDownload: spy(async (model: string) => {
            const key = keyOf(model);
            setDownload(downloadState('paused', { receivedBytes: downloads[key].receivedBytes, filesDone: downloads[key].filesDone }, key), key);
        }),
        deleteDownload: spy(async (model: string) => {
            const key = keyOf(model);
            setDownload(downloadState('none', {}, key), key);
        }),
        copiedModelFolder: spy((model: string) => copies[keyOf(model)]),
        // The folder moves into place and the check starts; a test moves it on with setDownload, as the native events do.
        importCopiedFolder: spy(async (model: string) => {
            const key = keyOf(model);
            copies[key] = null;
            setDownload(downloadState('checking', { receivedBytes: OFFLINE_MODELS[key].bytes, filesDone: fileTotals(key).files }, key), key);
        }),
        smokeRequest: spy((): OfflineSmokeRequest | null => options.smoke ?? null),
        smokeLog: spy((_step: string, _detail: string) => undefined),
        addListener: spy((event: string, listener: PieceListener | DownloadListener) => {
            const set = (event === 'onDownload' ? downloadListeners : listeners) as Set<typeof listener>;
            set.add(listener);
            return { remove: () => set.delete(listener) };
        }),
    };
    return {
        native: native as unknown as OfflineEngineNative & typeof native,
        listenerCount: () => listeners.size,
        downloadListenerCount: () => downloadListeners.size,
        /** The notifications the download posted, as iOS would show them. */
        posted: () => [...posted],
        /** The app ended and opened again: JavaScript's listeners are gone, the native downloads go on as they were. */
        relaunch() {
            downloadListeners.clear();
            listeners.clear();
        },
        setDownload,
        setFree(bytes: number) {
            free = bytes;
        },
        runId: () => pending?.runId ?? null,
        emit(text: string, runId = pending?.runId ?? 'none') {
            listeners.forEach((l) => l({ runId, text }));
        },
        finish(patch: Partial<OfflineRunRecord> = {}) {
            if (!pending) throw new Error('No reply is running.');
            pending.resolve(runRecord(pending.runId, patch));
            pending = null;
        },
        fail(code: string) {
            if (!pending) throw new Error('No reply is running.');
            pending.reject(Object.assign(new Error(code), { code }));
            pending = null;
        },
    };
}
