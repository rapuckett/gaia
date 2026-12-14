// Copyright(C) 2026 Advanced Micro Devices, Inc. All rights reserved.
// SPDX-License-Identifier: MIT

import * as Application from 'expo-application';
import Constants from 'expo-constants';
import * as Device from 'expo-device';

import { OFFLINE_MODELS, SMALL_MODEL_PIN, type OfflineModelKey } from '../modelFiles';

/** The TensorFold commit the Large model's engine is built from (optional-modules/gaia-offline-engine/README.md). */
export const TENSORFOLD_COMMIT = 'dfc9e456ce80a58ead9449ee56116dc331431ce5';

/** The llama.cpp release whose iOS xcframework runs the Small model, and that zip's sha256 (the same README). */
export const LLAMA_CPP_TAG = 'b13171';
export const LLAMA_XCFRAMEWORK_SHA256 = '63ce4af225bd12da9bfde5afe81bcb4e98c9e18a7d8ca6781e8dbc978870a271';

/** What a run's answers depend on besides the settings: the engine's source and the model's files. */
export interface EnginePins {
    engine: 'tensorfold' | 'llama.cpp';
    /** The TensorFold commit, or the llama.cpp release tag. */
    engine_version: string;
    /** llama.cpp only: the sha256 of the release's xcframework zip. */
    engine_artifact_sha256?: string;
    model_repo: string;
    model_revision: string;
    /** The Small model's one GGUF, with its sha256. */
    model_file?: string;
    model_sha256?: string;
}

/** The pins for a model; a model whose download isn't pinned has none, and the export says so instead of guessing. */
export function enginePins(key: OfflineModelKey): EnginePins {
    if (key === 'small') {
        const { repo, revision, file, sha256 } = SMALL_MODEL_PIN;
        if (!repo || !revision || !file || !sha256) throw new Error("The Small model isn't pinned (SMALL_MODEL_PIN in modelFiles.ts), so the export can't name its files.");
        return {
            engine: 'llama.cpp',
            engine_version: LLAMA_CPP_TAG,
            engine_artifact_sha256: LLAMA_XCFRAMEWORK_SHA256,
            model_repo: repo,
            model_revision: revision,
            model_file: file,
            model_sha256: sha256,
        };
    }
    const plan = OFFLINE_MODELS.large.plan;
    if (!plan) throw new Error("The Large model isn't pinned (LARGE_PLAN in modelFiles.ts), so the export can't name its files.");
    return { engine: 'tensorfold', engine_version: TENSORFOLD_COMMIT, model_repo: plan.repo, model_revision: plan.revision };
}

export interface BuildInfo {
    /** CFBundleShortVersionString. */
    version: string | null;
    /** CFBundleVersion, which the TestFlight lane stamps. */
    number: string | null;
    /** From app.config.ts, in builds with the engine; "-dirty" when the checkout had changes. */
    commit: string | null;
}

/** This build, as iOS and the embedded config say it; a null is a figure this build doesn't carry. */
export function buildInfo(): BuildInfo {
    const extra = Constants.expoConfig?.extra as { offlineEval?: { commit?: unknown } } | undefined;
    const commit = extra?.offlineEval?.commit;
    return {
        version: Application.nativeApplicationVersion,
        number: Application.nativeBuildVersion,
        commit: typeof commit === 'string' && commit ? commit : null,
    };
}

export interface DeviceInfo {
    /** The model identifier, such as iPhone17,2. Never the device's own name. */
    model: string | null;
    /** The marketing name, such as iPhone 16 Pro Max. */
    model_name: string | null;
    os_version: string | null;
    /** The model name folded to letters and digits (iphone16promax): the judge's baseline key. */
    device_class: string | null;
    memory_bytes: number | null;
}

/** "iPhone 16 Pro Max" → "iphone16promax". */
export function deviceClassOf(modelName: string | null): string | null {
    const folded = modelName?.toLowerCase().replace(/[^a-z0-9]/g, '') ?? '';
    return folded || null;
}

export function deviceInfo(): DeviceInfo {
    return {
        model: Device.modelId ?? null,
        model_name: Device.modelName,
        os_version: Device.osVersion,
        device_class: deviceClassOf(Device.modelName),
        memory_bytes: Device.totalMemory,
    };
}
