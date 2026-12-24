// Copyright(C) 2026 Advanced Micro Devices, Inc. All rights reserved.
// SPDX-License-Identifier: MIT

import type { OfflineDownloadPlan, OfflineModelId } from '../../../optional-modules/gaia-offline-engine';

/**
 * Every file of RadixArk/Qwen4-35B-A3B-NVFP4 at the pinned commit, from the Hugging Face tree API
 * (api/models/<repo>/tree/<revision>?recursive=true). sha256 is the LFS hash; Git-stored files have only a size.
 */
const LARGE_PLAN: OfflineDownloadPlan = {
    repo: 'RadixArk/Qwen4-35B-A3B-NVFP4',
    revision: 'b5e5f103d0413640b83981af5b9cb932fd0e6d53',
    files: [
        { path: '.gitattributes', bytes: 1_652 },
        { path: 'LICENSE', bytes: 11_544 },
        { path: 'README-tokenizer.md', bytes: 7_431 },
        { path: 'README.md', bytes: 7_099 },
        { path: 'config.json', bytes: 26_083 },
        { path: 'configuration.json', bytes: 29 },
        { path: 'encoding_qwen4.py', bytes: 32_745 },
        { path: 'generation_config.json', bytes: 201 },
        { path: 'hf_quant_config.json', bytes: 19_278 },
        { path: 'model-00001-of-00011.safetensors', bytes: 4_320_101_152, sha256: '566336d97ebfd9aeb83093cf024d40a73240790201dc6c4010e3aa442f189f63' },
        { path: 'model-00002-of-00011.safetensors', bytes: 4_320_101_160, sha256: '8cb0444328c504137fca8ade50c3b4a9f6220cdd94c4a41e25a0bd77d30d5ab5' },
        { path: 'model-00003-of-00011.safetensors', bytes: 4_320_101_160, sha256: 'af172e98b6e71431dcaf0ce3c54c418af3b5771703d15d6bb11c19e52de9d35a' },
        { path: 'model-00004-of-00011.safetensors', bytes: 4_320_101_168, sha256: '082608a9178ef1ef898637e4efcdf538db94a22257f704cc9d359254e13950f3' },
        { path: 'model-00005-of-00011.safetensors', bytes: 3_200_074_952, sha256: '8fbb9547980711d6650a4711561d72df9495c657912726d5c567cf24070a970b' },
        { path: 'model-00006-of-00011.safetensors', bytes: 5_001_858_732, sha256: 'ffb28872f4e6b7ded5d607543b3efe7a2e4227997cd6688b8d3a22da18c4899f' },
        { path: 'model-00007-of-00011.safetensors', bytes: 5_003_655_704, sha256: 'a9c6ee89bdf9226257a667c6dde66d8a9ae981f1ae8282a8c8937439642b5bd3' },
        { path: 'model-00008-of-00011.safetensors', bytes: 4_985_053_736, sha256: '44312db528b88f06f84f33a2b18a5c8635ecbfa9d56fbfb10ab4474d2564239d' },
        { path: 'model-00009-of-00011.safetensors', bytes: 5_003_360_472, sha256: '268bd47f06b70c160ecd70a151e2ed5cc18c30af3c3b3f939b7841445fc8a307' },
        { path: 'model-00010-of-00011.safetensors', bytes: 4_783_456_968, sha256: '090252248c2837f16c172572f091256ec74f6af20f6911c111b66f9273f3168e' },
        { path: 'model-00011-of-00011.safetensors', bytes: 1_620_050_576, sha256: '367f88bb517355a26207ba4414cec3eca215340f5c0816bf7f2e21a9f29dade5' },
        { path: 'model.safetensors.index.json', bytes: 13_708_825, sha256: 'd9a3a102b669ec1be69fb9fd532e4f8dab63a6505240c677ae3a276ab215294c' },
        { path: 'preprocessor_config.json', bytes: 476 },
        { path: 'processing_qwen4.py', bytes: 31_336 },
        { path: 'processor_config.json', bytes: 132 },
        { path: 'qwen4_detector.py', bytes: 7_781 },
        { path: 'test_compat_tool_order.py', bytes: 10_286 },
        { path: 'test_tokenization_qwen4.py', bytes: 4_003 },
        { path: 'tiktoken.model', bytes: 4_827_458, sha256: '0962a705e31bbe4a227efd28017240ad97378a5aeb16ea0fa0b818048dda7315' },
        { path: 'tokenization_qwen4.py', bytes: 14_766 },
        { path: 'tokenizer-compat/chat_template.jinja', bytes: 11_897 },
        { path: 'tokenizer-compat/merges.txt', bytes: 3_600_846 },
        { path: 'tokenizer-compat/tokenizer.json', bytes: 13_305_274, sha256: 'acfb8b5f1aefe5b6705cb33f4bd82e0525efcd6c26658f26a15397696983262e' },
        { path: 'tokenizer-compat/tokenizer_config.json', bytes: 8_645 },
        { path: 'tokenizer-compat/vocab.json', bytes: 6_970_804 },
        { path: 'tokenizer_config.json', bytes: 7_334 },
        { path: 'video_preprocessor_config.json', bytes: 471 },
    ],
    // The engine loads tokenizer.json from the top of the folder, and this repo keeps it only in tokenizer-compat/.
    copies: [{ from: 'tokenizer-compat/tokenizer.json', to: 'tokenizer.json' }],
};

export type OfflineModelKey = 'small' | 'large';

/**
 * The Small model's one GGUF (GAIA's own file, Lemonade's built-in), pinned. A download refuses, naming what is missing, if any part is cleared. `bytes` and `sha256` are the file's size and Hugging Face LFS hash.
 */
export const SMALL_MODEL_PIN: { repo: string | null; revision: string | null; file: string | null; bytes: number | null; sha256: string | null } = {
    repo: 'unsloth/Qwen3.5-2B-GGUF',
    revision: 'f6d5376be1edb4d416d56da11e5397a961aca8ae',
    file: 'Qwen3.5-2B-UD-Q4_K_XL.gguf',
    bytes: 1_339_752_704,
    sha256: '0af96165ea615bea39a04118d63f0b6d35908aea850ee4a51aa6151d851b8b35',
};

/** The size the picker and the storage check use for the Small model until its file is pinned. */
export const SMALL_APPROX_BYTES = 1_339_752_704;

/** What the Small pin still lacks, in the order of SMALL_MODEL_PIN; empty once it is complete. */
export function smallPinMissing(pin: typeof SMALL_MODEL_PIN = SMALL_MODEL_PIN): string[] {
    return (Object.keys(pin) as (keyof typeof pin)[]).filter((name) => pin[name] === null);
}

function smallPlan(pin: typeof SMALL_MODEL_PIN): OfflineDownloadPlan | null {
    if (smallPinMissing(pin).length > 0) return null;
    return { repo: pin.repo!, revision: pin.revision!, files: [{ path: pin.file!, bytes: pin.bytes!, sha256: pin.sha256! }], copies: [] };
}

/** A figure the picker shows or enforces, with where it comes from. Only GAIA's own: pinned files, our limits, our measurements. */
export interface ModelStat<T> {
    value: T;
    source: string;
    date: string;
}

export interface MemoryNeed {
    /** physical: installed memory, for a model that streams from flash; available: what iOS lets the app allocate now. */
    kind: 'physical' | 'available';
    bytes: number;
    label: string;
}

const GIB = 1024 ** 3;

/** The one table of the numbers the on-device rows show; a measured figure (tests, speed) joins it as a new column. */
export const MODEL_STATS: Readonly<Record<OfflineModelKey, { download: ModelStat<number>; memory: ModelStat<MemoryNeed> }>> = {
    small: {
        download: { value: SMALL_MODEL_PIN.bytes ?? SMALL_APPROX_BYTES, source: 'size of the pinned GGUF', date: '2026-12-13' },
        // os_proc_available_memory with the increased memory limit: the app's headroom, not the phone's RAM.
        memory: { value: { kind: 'available', bytes: 2_000_000_000, label: '2 GB' }, source: "GAIA's limit, not a measured peak", date: '2026-12-13' },
    },
    large: {
        download: { value: LARGE_PLAN.files.reduce((sum, f) => sum + f.bytes, 0), source: 'sum of the pinned files', date: '2026-12-13' },
        // An 8 GB phone reports a bit under 8 GiB through ProcessInfo.physicalMemory, so the floor is 7 GiB.
        memory: { value: { kind: 'physical', bytes: 7 * GIB, label: '8 GB' }, source: "GAIA's limit, not a measured peak", date: '2026-12-13' },
    },
};

export interface OfflineModelEntry {
    key: OfflineModelKey;
    engineId: OfflineModelId;
    /** Documents/OfflineModels/<folder>, and the name the native downloader keys its state by. */
    folder: string;
    /** As the picker names it, kept whole in a right-to-left line. */
    name: string;
    /** Tagged Experimental, with a note that it makes more mistakes. */
    experimental: boolean;
    /** Null while the pin is incomplete: nothing can be downloaded or imported. */
    plan: OfflineDownloadPlan | null;
    /** The whole download. */
    bytes: number;
    memory: MemoryNeed;
}

export const OFFLINE_MODELS: Readonly<Record<OfflineModelKey, OfflineModelEntry>> = {
    small: {
        key: 'small',
        engineId: 'qwen3.5-2b-q4',
        folder: 'Qwen3.5-2B-UD-Q4_K_XL',
        name: 'Qwen3.5 2B',
        experimental: true,
        plan: smallPlan(SMALL_MODEL_PIN),
        bytes: MODEL_STATS.small.download.value,
        memory: MODEL_STATS.small.memory.value,
    },
    large: {
        key: 'large',
        engineId: 'qwen4-35b-a3b',
        // Builds 40 to 42 named this folder; it stays the same so their downloads still open.
        folder: 'Qwen4-35B-A3B-NVFP4',
        name: 'Qwen4 35B',
        experimental: false,
        plan: LARGE_PLAN,
        bytes: MODEL_STATS.large.download.value,
        memory: MODEL_STATS.large.memory.value,
    },
};

/** Every on-device model this build knows, offered or not: downloads are followed, and the eval runner can run, each of them. */
export const OFFLINE_MODEL_KEYS: readonly OfflineModelKey[] = ['small', 'large'];

/**
 * The one switch for the Small model in the picker, the Runs on sheet and New chat. On, tagged Experimental, though its
 * 2026-12-14 dry run scored 38%, below the 70% bar (Rich, 2026-12-23).
 */
export const SMALL_MODEL_OFFERED = true;

/** The models a person can pick, download or start a chat on. */
export function offeredModelKeys(): readonly OfflineModelKey[] {
    return SMALL_MODEL_OFFERED ? OFFLINE_MODEL_KEYS : OFFLINE_MODEL_KEYS.filter((key) => key !== 'small');
}

export function isOffered(key: OfflineModelKey): boolean {
    return offeredModelKeys().includes(key);
}

/** What the picker starts on. The Small model is experimental, so it is only ever a person's own pick. */
export function defaultModelKey(): OfflineModelKey {
    return 'large';
}

export function isModelKey(value: unknown): value is OfflineModelKey {
    return value === 'small' || value === 'large';
}

/** The model whose folder the native side named in an event. */
export function modelKeyForFolder(folder: string): OfflineModelKey | null {
    return OFFLINE_MODEL_KEYS.find((key) => OFFLINE_MODELS[key].folder === folder) ?? null;
}
