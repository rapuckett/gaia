// Copyright(C) 2026 Advanced Micro Devices, Inc. All rights reserved.
// SPDX-License-Identifier: MIT

import type { OfflineEngineSettings, OfflineLoadOptions, OfflineModelId, OfflineSystemPrompt } from '../../../optional-modules/gaia-offline-engine';
import type { OfflineModelEntry } from './modelFiles';
import { OFFLINE_SYSTEM_PROMPT } from './offlineSystemPrompt.gen';

/** Qwen4-35B-A3B on TensorFold, the large model. */
export const LARGE_MODEL_ID: OfflineModelId = 'qwen4-35b-a3b';

/** Qwen3.5-2B (a Q4 GGUF) on llama.cpp, the small model. */
export const SMALL_MODEL_ID: OfflineModelId = 'qwen3.5-2b-q4';

/** A download never starts unless the phone keeps this much free after it (OfflineModelDownloader.marginBytes). */
export const SPACE_MARGIN_BYTES = 2_000_000_000;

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
/** The engine reads the system prompt from this switch; it comes only from the load's `system`, so every run record names it. */
const SYSTEM_SETTING = 'TF_QWEN4_SYSTEM';

/** The offline chat's system prompt for `model`, with the sha256 and token cost its run records carry. */
export function systemPrompt(model: OfflineModelId): OfflineSystemPrompt {
    return { text: OFFLINE_SYSTEM_PROMPT.text, sha256: OFFLINE_SYSTEM_PROMPT.sha256, tokens: OFFLINE_SYSTEM_PROMPT.tokens[model] };
}

/**
 * The load for a model folder. The Large model gets the measured settings, the cache size, then any per-run overrides (for
 * A/B passes); the Small one runs on llama.cpp and takes its own LLAMA_* switches. Both get the offline system prompt, so
 * the chat and the eval runner, which both load through here, run the same one.
 */
export function loadOptions(model: OfflineModelEntry, modelDir: string, overrides: OfflineEngineSettings = {}, expertCacheMB = EXPERT_CACHE_MB): OfflineLoadOptions {
    if (model.key === 'small') return smallModelLoadOptions(modelDir, overrides);
    for (const name of Object.keys(overrides)) {
        if (!SETTING_NAME.test(name)) throw new Error(`${name} is not an engine setting; the engine reads only TF_QWEN4_* and TF_WO_* switches.`);
        if (name === SYSTEM_SETTING) throw new Error(`${SYSTEM_SETTING} is set from the offline system prompt (offlineSystemPrompt.gen.ts), never as a setting.`);
    }
    if (!Number.isInteger(expertCacheMB) || expertCacheMB < 1) throw new Error(`The expert cache must be a whole number of MB, not ${expertCacheMB}.`);
    return {
        model: LARGE_MODEL_ID,
        modelDir,
        context: CHAT_CONTEXT,
        settings: { ...MEASURED_SETTINGS, TF_QWEN4_EXPERT_CACHE_MB: String(expertCacheMB), ...overrides },
        system: systemPrompt(LARGE_MODEL_ID),
    };
}

/** The switches the llama.cpp engine reads (LlamaBackend.settingNames); unset, it runs every layer on the GPU. */
export const SMALL_MODEL_SETTINGS = ['LLAMA_N_BATCH', 'LLAMA_N_GPU_LAYERS', 'LLAMA_N_THREADS', 'LLAMA_SEED'] as const;

/** The small model's load: a folder holding its one .gguf file, the chat context, and any per-run switches. */
export function smallModelLoadOptions(modelDir: string, overrides: OfflineEngineSettings = {}): OfflineLoadOptions {
    for (const name of Object.keys(overrides)) {
        if (!(SMALL_MODEL_SETTINGS as readonly string[]).includes(name)) {
            throw new Error(`${name} is not a llama.cpp setting; the small model reads only ${SMALL_MODEL_SETTINGS.join(', ')}.`);
        }
    }
    return { model: SMALL_MODEL_ID, modelDir, context: CHAT_CONTEXT, settings: { ...overrides }, system: systemPrompt(SMALL_MODEL_ID) };
}
