// Copyright(C) 2026 Advanced Micro Devices, Inc. All rights reserved.
// SPDX-License-Identifier: MIT

import type { OfflineEngineNative, OfflineModelStatus, OfflineRunRecord, OfflineTelemetry } from '../../optional-modules/gaia-offline-engine';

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

type PieceListener = (event: { runId: string; text: string }) => void;

/**
 * A stand-in for the native engine: `chat` waits until the test calls `finish` (or `fail`), and `emit` streams a piece
 * the way the engine does, with the run id the store passed.
 */
export function fakeOfflineEngine(folder: OfflineModelStatus = READY_FOLDER) {
    const listeners = new Set<PieceListener>();
    let pending: { runId: string; resolve: (r: OfflineRunRecord) => void; reject: (e: Error) => void } | null = null;
    const native = {
        defaultModelFolder: jest.fn(() => READY_FOLDER.path),
        modelStatus: jest.fn((path: string) => ({ ...folder, path })),
        telemetry: jest.fn(() => TELEMETRY),
        runLogPath: jest.fn(() => '/var/mobile/Containers/Data/Application/APP/Library/Application Support/GaiaOfflineEngine/runs.jsonl'),
        load: jest.fn(async () => ({ loadSeconds: 13, before: TELEMETRY, after: TELEMETRY })),
        chat: jest.fn(
            (runId: string) =>
                new Promise<OfflineRunRecord>((resolve, reject) => {
                    pending = { runId, resolve, reject };
                }),
        ),
        stop: jest.fn(),
        reset: jest.fn(async () => undefined),
        close: jest.fn(async () => undefined),
        greedyCheck: jest.fn(async (o: { runId: string }) => runRecord(o.runId, { kind: 'greedy', ttftSeconds: null, ids: [1, 2] })),
        addListener: jest.fn((_event: string, listener: PieceListener) => {
            listeners.add(listener);
            return { remove: () => listeners.delete(listener) };
        }),
    };
    return {
        native: native as unknown as OfflineEngineNative & typeof native,
        listenerCount: () => listeners.size,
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
