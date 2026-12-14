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
    /** *.gguf files, which the llama.cpp model is. */
    ggufs: number;
    bytes: number;
}

/** The models a load can name, each on its own engine: Qwen4-35B-A3B on TensorFold, Qwen3.5-2B (a Q4 GGUF) on llama.cpp. */
export type OfflineModelId = 'qwen4-35b-a3b' | 'qwen3.5-2b-q4';

/** Qwen4's TF_QWEN4_* / TF_WO_* switches, or the llama.cpp model's LLAMA_N_BATCH, LLAMA_N_GPU_LAYERS, LLAMA_N_THREADS, LLAMA_SEED. */
export type OfflineEngineSettings = Record<string, string>;

/** What a run record says of the system prompt a model loaded with. */
export interface OfflineSystemPromptStamp {
    /** The sha256 of the prompt's UTF-8 text; the engine refuses a load whose text doesn't match it. */
    sha256: string;
    /** The system turn's tokens with this model's tokenizer, as measured when the prompt was generated. */
    tokens: number;
}

/** A system message that heads every conversation of the load (offlineSystemPrompt.gen.ts). */
export interface OfflineSystemPrompt extends OfflineSystemPromptStamp {
    text: string;
}

export interface OfflineLoadOptions {
    /** Picks the engine. Left out, as build 40's JS does, it is qwen4-35b-a3b. */
    model?: OfflineModelId;
    /** Qwen4: the checkpoint folder. The llama.cpp model: a folder holding exactly one .gguf file. */
    modelDir: string;
    /** Tokens the session's stream holds; for the llama.cpp model 0 means its default, 4096. */
    context: number;
    settings: OfflineEngineSettings;
    /** Left out, the conversation has no system message. */
    system?: OfflineSystemPrompt;
}

export interface OfflineLoadResult {
    model: OfflineModelId;
    loadSeconds: number;
    before: OfflineTelemetry;
    after: OfflineTelemetry;
}

/** One measured run, as written to runs.jsonl and the unified log (GAIA_OFFLINE_RUN). Holds no message text. */
export interface OfflineRunRecord {
    runId: string;
    kind: 'chat' | 'greedy';
    model: OfflineModelId;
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
    /** The system prompt the model loaded with; null when it loaded with none, and for greedy checks. */
    systemPrompt: OfflineSystemPromptStamp | null;
    /** Greedy checks only: the generated token ids. */
    ids?: number[];
}

/** runs.jsonl's newest entry when it says the last process died mid-step (its breadcrumb was still there at launch). */
export interface OfflineSuspectedCrash {
    /** open, prefill or stream. */
    step: string;
    /** The model the step was for; null in a breadcrumb an older build left. */
    model: OfflineModelId | null;
    startedAt: string | null;
}

export interface OfflineGreedyOptions {
    runId: string;
    modelDir: string;
    promptIds: number[];
    maxNew: number;
    context: number;
    settings: OfflineEngineSettings;
}

/** One file of the model repo, as a download lists it. */
export interface OfflineModelFile {
    path: string;
    bytes: number;
    /** The Hugging Face LFS sha256, checked once the file is whole; files kept in Git have only a size. */
    sha256?: string;
}

/** A file the engine reads from a place the repo doesn't keep it, copied while the files are checked. */
export interface OfflineModelCopy {
    from: string;
    to: string;
}

/** What a download fetches; `revision` is a commit, so a moved branch can't change the files under a half-done download. */
export interface OfflineDownloadPlan {
    repo: string;
    revision: string;
    files: OfflineModelFile[];
    copies: OfflineModelCopy[];
}

/** waitingWifi is a running download with no Wi-Fi to use: it never uses cellular, a hotspot or Low Data Mode. */
export type OfflineDownloadPhase = 'none' | 'downloading' | 'waitingWifi' | 'paused' | 'checking' | 'stopped' | 'ready';

export interface OfflineDownloadState {
    phase: OfflineDownloadPhase;
    receivedBytes: number;
    totalBytes: number;
    /** The plan's files plus its copies. */
    fileCount: number;
    filesDone: number;
    /** While checking: the file being checked, from 1. */
    checked: number;
    /** Why it stopped, as iOS or the downloader says it. */
    error: string | null;
    /** A file that didn't match its size or sha256 and is being fetched again. */
    refetching: string | null;
}

/** A download's state as the native side announces it, with the model folder it is for. */
export interface OfflineDownloadEvent extends OfflineDownloadState {
    model: string;
}

/** The local notification's words, in the app's language, posted when a download finishes or fails (never on a pause or a delete). */
export interface OfflineDownloadNotice {
    readyTitle: string;
    readyBody: string;
    failedTitle: string;
    failedBody: string;
}

/** A smoke run asked for by launch arguments (`-GaiaOfflineSmoke <prompt>`, `-GaiaOfflineSmokeSettings K=V,K=V`). */
export interface OfflineSmokeRequest {
    prompt: string;
    settings: OfflineEngineSettings;
}

export interface OfflineEngineNative {
    /** Documents/OfflineModels/<model>, kept out of backups. `model` is a folder name (Qwen4-35B-A3B-NVFP4). */
    defaultModelFolder(model: string): string;
    modelStatus(path: string): OfflineModelStatus;
    telemetry(): OfflineTelemetry;
    /** The phone's installed memory, in bytes. */
    physicalMemory(): number;
    /** Free bytes on the volume that holds the model folder, as iOS counts room for important data. */
    freeSpace(): number;
    /** Each model has its own download, so one can be ready while another runs. */
    downloadState(model: string): OfflineDownloadState;
    /**
     * Starts, or resumes from each file's resume data, into the model's folder. Refused when free space is under what's
     * left plus 2 GB. It runs in iOS's background session, so it goes on while the app is in the background, suspended or
     * ended by iOS, and a launch reattaches to it. `notice` is posted when it finishes or fails; left out, the download
     * keeps the one it was started with.
     */
    startDownload(model: string, plan: OfflineDownloadPlan, notice?: OfflineDownloadNotice): Promise<void>;
    /** Documents/<model>, where Finder's file sharing puts the model folder dragged onto the app; null when absent. */
    copiedModelFolder(model: string): string | null;
    /**
     * Moves the copied folder into the model's folder by rename (its files replace any already there), keeps it out of
     * backups, deletes what the plan doesn't list, then checks it as a download is checked: a file that fails its size or
     * sha256 downloads again. Refused while a download runs or is checked, and once the model is ready.
     */
    importCopiedFolder(model: string, plan: OfflineDownloadPlan): Promise<void>;
    /** Keeps the running file's resume data. */
    pauseDownload(model: string): Promise<void>;
    /** Stops the model's download and deletes its folder and every file's resume data. */
    deleteDownload(model: string): Promise<void>;
    /** The launch's smoke request; null on an ordinary launch. */
    smokeRequest(): OfflineSmokeRequest | null;
    /** One `GAIA_OFFLINE_SMOKE <step> <detail>` line in the unified log (category smoke). */
    smokeLog(step: string, detail: string): void;
    /** Application Support/GaiaOfflineEngine/runs.jsonl. */
    runLogPath(): string;
    /** runs.jsonl as a file:// URL for the share sheet; null until a run has written to it. */
    runLogUrl(): string | null;
    /** The suspected crash when it is runs.jsonl's newest entry; null otherwise, and once any later line is written. */
    lastCrash(): OfflineSuspectedCrash | null;
    load(options: OfflineLoadOptions): Promise<OfflineLoadResult>;
    /** Streams the reply as `onPiece` events with this run id; resolves with the run's record once the turn ends. */
    chat(runId: string, text: string, options: { maxNew: number; temperature: number }): Promise<OfflineRunRecord>;
    /** Ends the running turn at its next token. */
    stop(): void;
    /** Forgets the conversation; the model stays loaded. */
    reset(): Promise<void>;
    close(): Promise<void>;
    /** Qwen4 only. Loads its own copy of the model, so the chat session must be closed. */
    greedyCheck(options: OfflineGreedyOptions): Promise<OfflineRunRecord>;
    addListener(event: 'onPiece', listener: (event: { runId: string; text: string }) => void): EventSubscription;
    addListener(event: 'onRun', listener: (event: OfflineRunRecord) => void): EventSubscription;
    addListener(event: 'onDownload', listener: (event: OfflineDownloadEvent) => void): EventSubscription;
}

const native = Platform.OS === 'ios' ? requireOptionalNativeModule<OfflineEngineNative>('GaiaOfflineEngine') : null;

/** The engine; null unless this is an iOS build made with GAIA_OFFLINE_ENGINE=1. */
export function offlineEngine(): OfflineEngineNative | null {
    return native;
}
