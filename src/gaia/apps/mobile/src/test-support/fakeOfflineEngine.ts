// Copyright(C) 2026 Advanced Micro Devices, Inc. All rights reserved.
// SPDX-License-Identifier: MIT

import type {
    OfflineDownloadState,
    OfflineEngineNative,
    OfflineModelStatus,
    OfflineRunRecord,
    OfflineSmokeRequest,
    OfflineSuspectedCrash,
    OfflineTelemetry,
} from '../../optional-modules/gaia-offline-engine';
import { MODEL_PLAN } from '../features/offline/modelFiles';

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

export const READY_FOLDER: OfflineModelStatus = {
    path: '/var/mobile/Containers/Data/Application/APP/Documents/OfflineModels/Qwen4-35B-A3B-NVFP4',
    exists: true,
    hasConfig: true,
    hasTokenizer: true,
    hasChatTemplate: true,
    shards: 26,
    bytes: 46_900_000_000,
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
        ...patch,
    };
}

const MODEL_BYTES = MODEL_PLAN.files.reduce((sum, f) => sum + f.bytes, 0);

/** A download of the pinned model in `phase`, with the plan's totals; `patch` sets the rest. */
export function downloadState(phase: OfflineDownloadState['phase'], patch: Partial<OfflineDownloadState> = {}): OfflineDownloadState {
    const none = phase === 'none';
    return {
        phase,
        receivedBytes: phase === 'ready' ? MODEL_BYTES : 0,
        totalBytes: none ? 0 : MODEL_BYTES,
        fileCount: none ? 0 : MODEL_PLAN.files.length + MODEL_PLAN.copies.length,
        filesDone: phase === 'ready' ? MODEL_PLAN.files.length : 0,
        checked: 0,
        error: null,
        refetching: null,
        ...patch,
    };
}

/** Room for the model and its 2 GB margin, with plenty to spare. */
export const ROOMY_FREE = 120_000_000_000;

type PieceListener = (event: { runId: string; text: string }) => void;
type DownloadListener = (event: OfflineDownloadState) => void;

export interface FakeOfflineEngineOptions {
    /** Where the download stands; ready unless a test says otherwise. */
    download?: OfflineDownloadState;
    free?: number;
    /** runs.jsonl's file URL; null (the default) until a run wrote to it. */
    runLog?: string | null;
    /** The folder Finder copied into Documents; null (the default) when there is none. */
    copied?: string | null;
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
    let download = options.download ?? downloadState('ready');
    let free = options.free ?? ROOMY_FREE;
    let copied = options.copied ?? null;
    const setDownload = (next: OfflineDownloadState) => {
        download = next;
        downloadListeners.forEach((l) => l(next));
    };
    let pending: { runId: string; resolve: (r: OfflineRunRecord) => void; reject: (e: Error) => void } | null = null;
    const native = {
        defaultModelFolder: spy(() => READY_FOLDER.path),
        modelStatus: spy((path: string) => ({ ...folder, path })),
        telemetry: spy(() => TELEMETRY),
        runLogPath: spy(() => '/var/mobile/Containers/Data/Application/APP/Library/Application Support/GaiaOfflineEngine/runs.jsonl'),
        runLogUrl: spy(() => options.runLog ?? null),
        lastCrash: spy(() => options.crash ?? null),
        load: spy(async () => ({ model: 'qwen4-35b-a3b' as const, loadSeconds: 13, before: TELEMETRY, after: TELEMETRY })),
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
        downloadState: spy(() => download),
        startDownload: spy(async () => setDownload(downloadState('downloading', { receivedBytes: download.receivedBytes, filesDone: download.filesDone }))),
        pauseDownload: spy(async () => setDownload(downloadState('paused', { receivedBytes: download.receivedBytes, filesDone: download.filesDone }))),
        deleteDownload: spy(async () => setDownload(downloadState('none'))),
        copiedModelFolder: spy(() => copied),
        // The folder moves into place and the check starts; a test moves it on with setDownload, as the native events do.
        importCopiedFolder: spy(async () => {
            copied = null;
            setDownload(downloadState('checking', { receivedBytes: MODEL_BYTES, filesDone: MODEL_PLAN.files.length }));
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
