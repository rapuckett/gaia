// Copyright(C) 2026 Advanced Micro Devices, Inc. All rights reserved.
// SPDX-License-Identifier: MIT

import { requireOptionalNativeModule, type EventSubscription } from 'expo';
import { Platform } from 'react-native';

/** Memory, heat and battery at one moment. A null footprint means iOS refused to report it. */
export interface OfflineTelemetry {
    footprintBytes: number | null;
    peakFootprintBytes: number | null;
    /** os_proc_available_memory: what the app may still allocate before iOS ends it. */
    availableBytes: number;
    /** ProcessInfo.thermalState: 0 nominal, 1 fair, 2 serious, 3 critical. */
    thermalState: 0 | 1 | 2 | 3;
    /** 0 to 1, or -1 when iOS doesn't know. */
    batteryLevel: number;
    batteryState: 'unknown' | 'unplugged' | 'charging' | 'full';
    lowPower: boolean;
}

/** What a model folder holds, checked before a load. */
export interface OfflineModelStatus {
    path: string;
    exists: boolean;
    hasConfig: boolean;
    hasTokenizer: boolean;
    hasChatTemplate: boolean;
    shards: number;
    bytes: number;
}

/** The engine's TF_QWEN4_* / TF_WO_* switches. */
export type OfflineEngineSettings = Record<string, string>;

export interface OfflineLoadOptions {
    modelDir: string;
    /** Tokens the session's stream holds. */
    context: number;
    settings: OfflineEngineSettings;
}

export interface OfflineLoadResult {
    loadSeconds: number;
    before: OfflineTelemetry;
    after: OfflineTelemetry;
}

/** One measured run, as written to runs.jsonl and the unified log (GAIA_OFFLINE_RUN). Holds no message text. */
export interface OfflineRunRecord {
    runId: string;
    kind: 'chat' | 'greedy';
    startedAt: string;
    ok: boolean;
    error: string | null;
    stopped: boolean;
    ttftSeconds: number | null;
    totalSeconds: number;
    loadSeconds: number | null;
    prefillSeconds: number;
    prefillTokensPerSecond: number;
    decodeSeconds: number;
    decodeTokensPerSecond: number;
    generated: number;
    promptTokens: number;
    contextTokens: number;
    runPeakFootprintBytes: number | null;
    minAvailableBytes: number;
    start: OfflineTelemetry;
    end: OfflineTelemetry;
    settings: OfflineEngineSettings;
    /** Greedy checks only: the generated token ids. */
    ids?: number[];
}

export interface OfflineGreedyOptions {
    runId: string;
    modelDir: string;
    promptIds: number[];
    maxNew: number;
    context: number;
    settings: OfflineEngineSettings;
}

export interface OfflineEngineNative {
    /** Documents/OfflineModels/Qwen4-35B-A3B-NVFP4, kept out of backups. */
    defaultModelFolder(): string;
    modelStatus(path: string): OfflineModelStatus;
    telemetry(): OfflineTelemetry;
    /** Application Support/GaiaOfflineEngine/runs.jsonl. */
    runLogPath(): string;
    load(options: OfflineLoadOptions): Promise<OfflineLoadResult>;
    /** Streams the reply as `onPiece` events with this run id; resolves with the run's record once the turn ends. */
    chat(runId: string, text: string, options: { maxNew: number; temperature: number }): Promise<OfflineRunRecord>;
    /** Ends the running turn at its next token. */
    stop(): void;
    /** Forgets the conversation; the model stays loaded. */
    reset(): Promise<void>;
    close(): Promise<void>;
    /** Loads its own copy of the model, so the chat session must be closed. */
    greedyCheck(options: OfflineGreedyOptions): Promise<OfflineRunRecord>;
    addListener(event: 'onPiece', listener: (event: { runId: string; text: string }) => void): EventSubscription;
    addListener(event: 'onRun', listener: (event: OfflineRunRecord) => void): EventSubscription;
}

const native = Platform.OS === 'ios' ? requireOptionalNativeModule<OfflineEngineNative>('GaiaOfflineEngine') : null;

/** The engine; null unless this is an iOS build made with GAIA_OFFLINE_ENGINE=1. */
export function offlineEngine(): OfflineEngineNative | null {
    return native;
}
