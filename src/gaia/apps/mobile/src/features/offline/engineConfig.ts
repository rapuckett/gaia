// Copyright(C) 2026 Advanced Micro Devices, Inc. All rights reserved.
// SPDX-License-Identifier: MIT

import type { OfflineEngineSettings, OfflineLoadOptions } from '../../../optional-modules/gaia-offline-engine';
import type { OfflineModelEntry } from './modelFiles';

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

/**
 * The load for a model folder. The Large model gets the measured settings, the cache size, then any per-run overrides (for
 * A/B passes); the Small one runs on llama.cpp, which reads no TF_* switch, so it takes none.
 */
export function loadOptions(model: OfflineModelEntry, modelDir: string, overrides: OfflineEngineSettings = {}, expertCacheMB = EXPERT_CACHE_MB): OfflineLoadOptions {
    if (model.key === 'small') {
        if (Object.keys(overrides).length > 0) throw new Error(`The ${model.name} model runs on llama.cpp, which takes no engine settings: ${Object.keys(overrides).join(', ')}.`);
        return { model: model.engineId, modelDir, context: CHAT_CONTEXT, settings: {} };
    }
    for (const name of Object.keys(overrides)) {
        if (!SETTING_NAME.test(name)) throw new Error(`${name} is not an engine setting; the engine reads only TF_QWEN4_* and TF_WO_* switches.`);
    }
    if (!Number.isInteger(expertCacheMB) || expertCacheMB < 1) throw new Error(`The expert cache must be a whole number of MB, not ${expertCacheMB}.`);
    return {
        model: model.engineId,
        modelDir,
        context: CHAT_CONTEXT,
        settings: { ...MEASURED_SETTINGS, TF_QWEN4_EXPERT_CACHE_MB: String(expertCacheMB), ...overrides },
    };
}
