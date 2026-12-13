// Copyright(C) 2026 Advanced Micro Devices, Inc. All rights reserved.
// SPDX-License-Identifier: MIT

import type { OfflineEngineSettings, OfflineLoadOptions } from '../../../optional-modules/gaia-offline-engine';

/** The checkpoint the engine runs: Apache-2.0, not gated, 46.9 GB of safetensors. A different quant from the PC's GGUF. */
export const OFFLINE_MODEL = {
    repo: 'RadixArk/Qwen4-35B-A3B-NVFP4',
    folderName: 'Qwen4-35B-A3B-NVFP4',
    bytes: 46_900_000_000,
} as const;

/** The expert cache measured on an iPhone 16 Pro Max (~4.3 GiB peak); larger ones ran out of memory or were slower. */
export const EXPERT_CACHE_MB = 1536;

/** Tokens the chat stream holds; a longer chat ends with the engine's "ContextFull" and starts again. */
export const CHAT_CONTEXT = 4096;

/** The longest reply one turn may stream. */
export const MAX_REPLY_TOKENS = 512;

/** Greedy, so a reply can be checked against the Mac twin's. */
export const TEMPERATURE = 0;

/** TensorFold's measured iPhone configuration (docs/ios-phone.md at the pinned commit), with the cache size set apart. */
export const MEASURED_SETTINGS: Readonly<OfflineEngineSettings> = {
    TF_QWEN4_ROUTED: '1',
    TF_QWEN4_RESIDENT_Q8: '1',
    TF_QWEN4_GPU_WARM: '1',
    TF_QWEN4_GPU_WARM_GAP_US: '1000',
    TF_QWEN4_EXPERT_SPLIT: '1',
    TF_QWEN4_EXPERT_FORECAST_SRC: '1',
    TF_QWEN4_EXPERT_FORECAST: '2',
    TF_QWEN4_TG32: '3',
    TF_QWEN4_MOE_SERIAL: '3',
    TF_QWEN4_MOE_SERIAL_T: '1',
};

const SETTING_NAME = /^(TF_QWEN4_|TF_WO_)[A-Z0-9_]+$/;

/** The load for a model folder: the measured settings, the cache size, then any per-run overrides (for A/B passes). */
export function loadOptions(modelDir: string, overrides: OfflineEngineSettings = {}, expertCacheMB = EXPERT_CACHE_MB): OfflineLoadOptions {
    for (const name of Object.keys(overrides)) {
        if (!SETTING_NAME.test(name)) throw new Error(`${name} is not an engine setting; the engine reads only TF_QWEN4_* and TF_WO_* switches.`);
    }
    if (!Number.isInteger(expertCacheMB) || expertCacheMB < 1) throw new Error(`The expert cache must be a whole number of MB, not ${expertCacheMB}.`);
    return {
        modelDir,
        context: CHAT_CONTEXT,
        settings: { ...MEASURED_SETTINGS, TF_QWEN4_EXPERT_CACHE_MB: String(expertCacheMB), ...overrides },
    };
}

/** One file of the model repo, as a download lists it. */
export interface OfflineModelFile {
    path: string;
    bytes: number;
    /** The Hugging Face LFS sha256, checked once the file is whole. */
    sha256?: string;
}

/** What a download fetches; `revision` is a commit, so a moved branch can't change the files under a half-done download. */
export interface OfflineDownloadPlan {
    repo: string;
    revision: string;
    files: OfflineModelFile[];
}

export interface OfflineDownloadProgress {
    receivedBytes: number;
    totalBytes: number;
    finishedFiles: string[];
    /** Waiting for Wi-Fi: the download never uses cellular, a hotspot or Low Data Mode. */
    waitingForWifi: boolean;
}

/**
 * The model download's contract (the native side is OfflineModelDownloading): resumable, Wi-Fi only, in a background
 * URLSession into Documents/OfflineModels, which is kept out of backups. Nothing implements it yet.
 */
export interface OfflineModelDownload {
    start(plan: OfflineDownloadPlan): Promise<void>;
    /** Keeps each file's resume data. */
    pause(): Promise<void>;
    /** Deletes the partial files and their resume data. */
    cancel(): Promise<void>;
    progress(): OfflineDownloadProgress;
}

/** A file's URL on Hugging Face at a pinned commit. */
export function modelFileUrl(plan: Pick<OfflineDownloadPlan, 'repo' | 'revision'>, path: string): string {
    if (!/^[0-9a-f]{40}$/.test(plan.revision)) throw new Error(`The download needs a 40-character commit id, not "${plan.revision}".`);
    return `https://huggingface.co/${plan.repo}/resolve/${plan.revision}/${path.split('/').map(encodeURIComponent).join('/')}`;
}
