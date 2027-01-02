// Copyright(C) 2026 Advanced Micro Devices, Inc. All rights reserved.
// SPDX-License-Identifier: MIT

import type { SetupCatalogEntry, SetupModelProgress, SetupRole, SetupTest } from '@webui/types';

import { GaiaApiError, GaiaNetworkError } from '@/api/errors';
import { createFakeClient, ONE_AGENT, TWO_AGENTS, withAgent, type FakeClientData } from '@/api/fake';
import type { AgentPrograms, GaiaClient, GpuMemoryStatus, PreflightReport, SetupPlan, SetupRunStatus } from '@/api/client.types';

import type { SetupStage } from './flow';

/** A setup step in one state: the stage's body, the plan screen it opens on arrival, and the fake PC's answers. */
export interface SetupScene {
    stage: SetupStage;
    screen?: 'gpu' | 'key' | 'models' | 'agent';
    data: FakeClientData;
    /** The whole setup screen (rail, navigation, language, notes) instead of one step body; `again` is a re-run from Settings, `viewing` a step behind the live one. */
    shell?: { again?: boolean; viewing?: SetupStage };
    /** A confirm sheet open over the step, as the setup request builders word it. */
    confirm?: ConfirmScene;
    /** The download chip above the step. */
    chip?: boolean;
    /** Optional models already added, so their buttons read Added (FR-DL-08). */
    queued?: string[];
    /** The existing-server offer with this picked and typed, and its confirm sheet up when `confirming` (FR-CHECK-03). */
    offer?: { pick: 'gaia' | 'external'; key?: string; confirming?: boolean };
    /** "Use a model server on another PC" opened, with this typed and its confirm sheet up when `confirming` (FR-PLAN-11). */
    otherServer?: { url?: string; key?: string; confirming?: boolean };
    /** "Use models already on this PC" opened, with this path typed and Use this folder pressed when `submit` (FR-MODELS-16). */
    modelsFolder?: { path?: string; submit?: boolean };
    /** Customize's "Compare the two" open on arrival. */
    agentCompareOpen?: boolean;
    /** The wait setup shows after Continue with gaiacpp picked and not on the PC: its download failed, or the PC restarted and dropped it. */
    agentWait?: 'failed' | 'interrupted';
    /** The key screen connected a provider, so the download step says which model answers (FR-KEY-02). */
    keyAccepted?: boolean;
}

export type ConfirmScene = 'low-disk' | 'no-fit-many' | 'no-fit-one' | 'no-fit-tight' | 'server-low-disk' | 'server-no-fit';

const entry = (over: Partial<SetupCatalogEntry> & { id: string }): SetupCatalogEntry => ({
    name: over.id, roles: ['chat'], purpose: 'Answers your chats', if_skipped: null, recipe: 'llamacpp', size_gb: 1, full_size_gb: 1,
    partial: false, partial_gb: 0, downloaded: false, in_lemonade: true, recommended: false, planned: false,
    gaia_model: true, selected: false, skipped: false, chat_choice: true, support: 'verified', reads_images: false,
    reads_mail: true, creates_images: true, source: 'huggingface.co/amd', fits: true, need_gb: 2, capacity_gb: 16, fit_reason: null,
    setup_offer: over.fits !== false, ...over,
});

const GEMMA_ID = 'Gemma-4-E4B-it-GGUF';
const QWEN_ID = 'Qwen3.6-35B-A3B-GGUF';
const EMBED_ID = 'user.embeddinggemma-300m-GGUF';
const LONG_NAME = 'Qwen3.6 35B A3B Multimodal Extended Reasoning Preview GGUF Q4_K_M with a 64K context window';

const GEMMA = entry({ id: GEMMA_ID, name: 'Gemma 4 E4B (Multimodal)', roles: ['chat', 'vision'], size_gb: 5.97, full_size_gb: 5.97, recommended: true, planned: true, selected: true, need_gb: 8.3, reads_images: true, reads_mail: false, creates_images: false });
const EMBED = entry({ id: EMBED_ID, name: 'EmbeddingGemma 300M', roles: ['embedding'], purpose: 'Searches your files', size_gb: 0.33, full_size_gb: 0.33, recommended: true, planned: true, selected: true, chat_choice: false, need_gb: 1.3 });
const QWEN = entry({ id: QWEN_ID, name: 'Qwen3.6 35B A3B (Multimodal)', roles: ['chat', 'vision'], size_gb: 23.3, full_size_gb: 23.3, fits: false, need_gb: 26.8, reads_images: true });
const MINE = entry({ id: 'user.my-own-model-GGUF', name: 'My own model', gaia_model: false, downloaded: true, size_gb: 0, support: 'untested', fits: null, need_gb: null, capacity_gb: null });
const FLM = entry({ id: 'gemma4-it-e2b-FLM', name: 'Gemma 4 E2B (NPU)', recipe: 'flm', size_gb: 0, downloaded: true, gaia_model: false, fits: null, need_gb: null, capacity_gb: null });
const SPEECH = entry({ id: 'Whisper-Large-v3-Turbo', name: 'Whisper Large v3 Turbo', roles: ['speech'], purpose: 'Turns speech into text', size_gb: 1.6, support: null, chat_choice: false });
const VOICE = entry({ id: 'kokoro-v1', name: 'Kokoro', roles: ['voice'], purpose: 'Reads answers aloud', size_gb: 0.3, support: null, chat_choice: false });
const IMAGES = entry({ id: 'SDXL-Turbo', name: 'SDXL Turbo', roles: ['image_creation'], purpose: 'Makes pictures', size_gb: 6.9, support: null, chat_choice: false });
const NPU = entry({ id: 'gemma4-it-e4b-FLM', name: 'Gemma 4 E4B (NPU)', recipe: 'flm', size_gb: 9.1, full_size_gb: 9.1, need_gb: 10.2 });
const CATALOG = [GEMMA, EMBED, QWEN, NPU, MINE, FLM, SPEECH, VOICE, IMAGES];

const COMPONENTS: NonNullable<SetupPlan['components']> = [
    { id: 'server', version: '10.9.1', size_gb: 0.007, source: 'github.com/lemonade-sdk/lemonade/releases', installed: false },
    { id: 'backend', version: null, size_gb: 0.141, source: 'github.com/ggml-org/llama.cpp', installed: null },
    { id: 'agent', version: null, size_gb: null, source: 'hub.amd-gaia.ai', installed: true },
];

const PLAN: SetupPlan = {
    lemonade: { mode: 'gaia', url: 'http://127.0.0.1:13305/api/v1', reachable: true },
    chat_model: { id: GEMMA_ID, user_set: false, size_gb: 5.97, downloaded: false },
    recommended_model: GEMMA_ID, decided_after_server: false, memory_gb: 16, memory_source: 'AMD iGPU',
    capacity_gb: 16, left_for_apps_gb: 7.8, disk: { path: 'C:\\Users\\you\\.cache\\huggingface\\hub', free_gb: 25.3, reserve_gb: 0, source: 'lemonade' },
    download_gb: 6.3, disk_warning: null, skipped_models: [], options: [], models: [], catalog: CATALOG,
    components: COMPONENTS,
    backends: [
        { recipe: 'llamacpp', backend: 'vulkan', state: 'installed', default: true },
        { recipe: 'llamacpp', backend: 'cpu', state: 'installable', default: false },
        { recipe: 'flm', backend: 'npu', state: 'unsupported', default: false },
    ],
    system: {
        gaia_version: '0.25.4', gaia_home: 'C:\\Users\\you\\.gaia', agent_version: '0.3.3', lemonade_version: '2026.44.1',
        os: 'Windows 11 Pro 6.3 (Build 26300)', processor: 'AMD RYZEN AI MAX+ 395 w/ Radeon 8060S', physical_memory: '128.00 GB',
        devices: [
            { kind: 'cpu', name: 'AMD RYZEN AI MAX+ 395 w/ Radeon 8060S', family: 'x86_64', available: true, cores: 16, threads: 32 },
            { kind: 'amd_gpu', name: 'AMD Radeon(TM) 8060S Graphics', family: 'gfx1151', available: true, integrated: true },
            { kind: 'amd_npu', name: 'AMD RYZEN AI MAX+ 395 w/ Radeon 8060S', family: 'XDNA2', available: true },
        ],
    },
};

// A tight model reaches the plan only when the person picked it in Customize; the ladder recommends Gemma.
const QWEN_TIGHT = entry({ ...QWEN, fits: true, tight: true, planned: true, selected: true, need_gb: 27.1, capacity_gb: 32 });
const PLAN_TIGHT: SetupPlan = {
    ...PLAN, chat_model: { id: QWEN_ID, user_set: true, size_gb: 23.3, downloaded: false }, recommended_model: GEMMA_ID,
    memory_gb: 32, capacity_gb: 32, download_gb: 23.6,
    catalog: [{ ...GEMMA, planned: false, selected: false }, EMBED, QWEN_TIGHT, NPU, MINE, FLM, SPEECH, VOICE, IMAGES],
};
const PLAN_COLD: SetupPlan = { ...PLAN, lemonade: { mode: 'gaia', url: null, reachable: false }, decided_after_server: true, catalog: [] };
const PLAN_PRESENT: SetupPlan = { ...PLAN, download_gb: 0, catalog: CATALOG.map((e) => (e.planned ? { ...e, downloaded: true, size_gb: 0 } : e)) };
const PLAN_FOUND: SetupPlan = { ...PLAN, download_gb: 0, catalog: CATALOG.map((e) => (e.planned ? { ...e, size_gb: 0 } : e)) };
const PLAN_SHORT: SetupPlan = { ...PLAN, disk: { ...PLAN.disk, path: PLAN.disk?.path ?? null, reserve_gb: PLAN.disk?.reserve_gb ?? 0, source: 'lemonade', free_gb: 2.1 } };
const PLAN_NPU_NOT_READY: SetupPlan = {
    ...PLAN,
    npu: {
        present: true,
        ready: false,
        problems: [
            { code: 'access', title: '', fix: '', params: { device: '/dev/accel/accel0', group: 'render' } },
            { code: 'memlock', title: '', fix: '', params: { limit: '8 MB', fix: 'apply' } },
            { code: 'runtime', title: '', fix: '', params: { detail: 'flm-real: error while loading shared libraries: libreadline.so.8: cannot open shared object file' } },
        ],
    },
};
const PLAN_NO_VISION: SetupPlan = { ...PLAN, chat_model: { id: MINE.id, user_set: true, size_gb: 0, downloaded: true }, recommended_model: null };
// FR-MODELS-07: the NPU chat model reads images itself, so "What you'll get" names it for vision.
const NPU_READS = entry({ ...NPU, reads_images: true, roles: ['chat', 'vision'], recommended: true, planned: true, selected: true });
const PLAN_NPU_READS_IMAGES: SetupPlan = {
    ...PLAN, chat_model: { id: NPU.id, user_set: true, size_gb: 9.1, downloaded: false }, download_gb: 9.4,
    catalog: [{ ...GEMMA, planned: false, selected: false }, EMBED, QWEN, NPU_READS, MINE, FLM, SPEECH, VOICE, IMAGES],
};
const PLAN_NPU_UNUSABLE: SetupPlan = {
    ...PLAN,
    catalog: CATALOG.map((e) => (e.recipe === 'flm' ? { ...e, fits: false, fit_code: 'npu', fit_reason: 'needs an AMD Ryzen AI NPU and its driver' } : e)),
};
const PLAN_LONG: SetupPlan = {
    ...PLAN,
    chat_model: { id: QWEN_ID, user_set: true, size_gb: 23.3, downloaded: false },
    catalog: CATALOG.map((e) => (e.id === QWEN_ID
        ? { ...e, name: LONG_NAME, planned: true, selected: true, fits: true, need_gb: 14.2, purpose: 'Answers your chats, reads your images and works through long documents', source: 'huggingface.co/amd/a-repository-with-a-very-long-name-that-keeps-on-going/resolve/main' }
        : e)),
};
const PLAN_PARTIAL: SetupPlan = {
    ...PLAN, download_gb: 3.97,
    catalog: CATALOG.map((e) => (e.id === GEMMA_ID ? { ...e, partial: true, partial_gb: 2 } : e)),
};
// FR-PLAN-10: a model server on another PC with two GPUs; its chat model is untested for images and it already has an image model.
const SERVER_CHAT = entry({ id: 'Qwen3.6-27B-GGUF', name: 'Qwen3.6 27B', size_gb: 16.4, full_size_gb: 16.4, downloaded: true, recommended: true, planned: true, selected: true, need_gb: 19, capacity_gb: 48, vision_label: true });
const SERVER_IMAGES = entry({ id: 'Flux-2-Klein-4B', name: 'Flux 2 Klein 4B', roles: ['image_creation'], purpose: 'Makes pictures', size_gb: 8, downloaded: true, support: null, chat_choice: false, planned: false, selected: false, gaia_model: false, image_choice: true });
const PLAN_REMOTE: SetupPlan = {
    ...PLAN, lemonade: { mode: 'external', url: 'http://192.168.1.40:13305/api/v1', reachable: true, remote: true },
    chat_model: { id: SERVER_CHAT.id, user_set: false, size_gb: 16.4, downloaded: true }, recommended_model: SERVER_CHAT.id,
    memory_gb: 48, capacity_gb: 48, left_for_apps_gb: null, download_gb: 0.3, gpu_name: 'AMD Radeon PRO W7900',
    catalog: [SERVER_CHAT, entry({ ...EMBED }), entry({ ...IMAGES }), SERVER_IMAGES],
    system: {
        ...PLAN.system!, processor: 'AMD EPYC 9124', physical_memory: '256.00 GB', os: 'Ubuntu 24.04',
        devices: [
            { kind: 'cpu', name: 'AMD EPYC 9124', family: 'x86_64', available: true, cores: 16, threads: 32 },
            { kind: 'amd_gpu', name: 'AMD Radeon PRO W7900', family: 'gfx1100', available: true },
            { kind: 'amd_gpu', name: 'AMD Radeon PRO W7800', family: 'gfx1100', available: true },
        ],
    },
};

const PLAN_DONE: SetupPlan = { ...PLAN, catalog: CATALOG.map((e) => (e.gaia_model && !e.support ? e : { ...e, downloaded: true, size_gb: 0 })) };

export const GPU: GpuMemoryStatus = {
    applies: true, show_in_setup: true, hidden_reason: null, os: 'windows', method: 'guided',
    method_reason: 'On Windows this is set in AMD Software.', total_gb: 128, gpu_gb: 16, cpu_gb: 112,
    setting: { name: 'Variable Graphics Memory', current_gb: 16, min_gb: 4, max_gb: 96 }, reserve_gb: 16,
    needs_admin: true, needs_restart: true,
    presets: [{ setting_gb: 32, gpu_gb: 32, unlocks: [QWEN_ID] }, { setting_gb: 48, gpu_gb: 48, unlocks: [QWEN_ID] }, { setting_gb: 96, gpu_gb: 96, unlocks: [QWEN_ID] }],
    recommended_setting_gb: 32, models: [], pending: null, revert: { available: false, previous_setting_gb: null },
    guided_steps: ['Open AMD Software.', 'Set Variable Graphics Memory to 30 GiB.'],
};
const GPU_KEEP: GpuMemoryStatus = {
    ...GPU, recommended_setting_gb: null,
    models: [{ id: QWEN_ID, size_gb: 23.3, need_gb: 26.8, default: true, fits_now: true, fits_at_setting_gb: null }],
};
const NO_GPU: GpuMemoryStatus = { applies: false, show_in_setup: false, hidden_reason: 'This PC’s GPU has its own memory.', os: 'windows', method: 'unsupported', method_reason: '' };

const row = (id: string, roles: SetupRole[], state: SetupModelProgress['state'], done: number, total: number, extra: Partial<SetupModelProgress> = {}): SetupModelProgress => ({
    id, roles, state, bytes_done: done, bytes_total: total, speed_bps: 0, eta_s: null, error: null, error_kind: null,
    can_retry: state === 'failed', retrying_until: null, downloaded_before_gb: null, ...extra,
});
const test = (job: SetupTest['job'], state: SetupTest['state'], over: Partial<SetupTest> = {}): SetupTest => ({ job, subject: null, state, error: null, kind: null, seconds: null, ...over });

export const RUN: SetupRunStatus = {
    state: 'running', text: 'Downloading the models', chat_model: GEMMA_ID, skip_chat_model: false,
    steps: [], log_tail: [], command: 'gaia init --profile gaia',
    components: { server: 'done', backend: 'active' },
    models: [
        row(EMBED_ID, ['embedding'], 'verifying', 330e6, 330e6),
        row(GEMMA_ID, ['chat', 'vision'], 'downloading', 2e9, 5.97e9),
    ],
    overall: { bytes_done: 2.33e9, bytes_total: 6.3e9, speed_bps: 0, eta_s: null, percent: 36, failed: 0 },
};
const RUN_PARTS: SetupRunStatus = { ...RUN, models: [], overall: undefined, percent: 45, size: '63 MB of 141 MB' };
const RUN_ROW_FAILED: SetupRunStatus = {
    ...RUN,
    components: { server: 'done', backend: 'failed' },
    models: [
        row(EMBED_ID, ['embedding'], 'verifying', 330e6, 330e6),
        row(GEMMA_ID, ['chat', 'vision'], 'failed', 2e9, 5.97e9, { error: 'Connection reset by peer', error_kind: 'network' }),
        row(QWEN_ID, ['chat'], 'downloading', 7.6e9, 23.3e9),
    ],
    overall: { bytes_done: 9.93e9, bytes_total: 29.6e9, speed_bps: 0, eta_s: null, percent: 33, failed: 1 },
};
// FR-PLAN-06: a model failed before the server and backend started, so they say what they wait on.
const RUN_ROW_FAILED_WAITING: SetupRunStatus = { ...RUN_ROW_FAILED, components: {}, models: (RUN_ROW_FAILED.models ?? []).filter((m) => m.id !== QWEN_ID) };
const RUN_ROW_ACTIONS: SetupRunStatus = {
    ...RUN, state: 'failed', text: 'Setup stopped',
    models: [
        row(GEMMA_ID, ['chat', 'vision'], 'failed', 2e9, 5.97e9, { error: 'Connection reset by peer', error_kind: 'network' }),
        row(QWEN_ID, ['chat'], 'cancelled', 7.6e9, 23.3e9),
    ],
    overall: { bytes_done: 9.6e9, bytes_total: 29.3e9, speed_bps: 0, eta_s: null, percent: 33, failed: 1 },
};
const DONE_ROWS = [row(EMBED_ID, ['embedding'], 'ready', 330e6, 330e6), row(GEMMA_ID, ['chat', 'vision'], 'verifying', 5.97e9, 5.97e9)];
const RUN_AGENT_COMPONENT_FAILED: SetupRunStatus = {
    ...RUN, state: 'failed',
    components: { server: 'done', backend: 'done', agent: 'failed' },
    component_kinds: { agent: 'transient' },
    error: "`gaia init --profile gaia` failed (exit 1): GAIA 0.25.4rc11 is release candidate v0.25.4-rc11, which installs the GAIA agent built from its own commit. Could not read https://github.com/amd/gaia/releases/download/v0.25.4-rc11/gaia-agent-release.json (tried 3 times): HTTPSConnectionPool(host='github.com', port=443): Read timed out. (read timeout=30)",
    models: DONE_ROWS.map((m) => ({ ...m, state: 'ready' as const })),
    overall: { bytes_done: 6.3e9, bytes_total: 6.3e9, speed_bps: 0, eta_s: null, percent: 100, failed: 0 },
};
const RUN_VERIFY_FAILED: SetupRunStatus = {
    ...RUN, state: 'failed', text: 'Setup stopped',
    components: { server: 'done', backend: 'done', agent: 'done' },
    models: [
        row(EMBED_ID, ['embedding'], 'ready', 330e6, 330e6),
        row(GEMMA_ID, ['chat', 'vision'], 'failed', 5.97e9, 5.97e9, { error: 'The downloaded file failed its check.', error_kind: 'verify' }),
    ],
    overall: { bytes_done: 6.3e9, bytes_total: 6.3e9, speed_bps: 0, eta_s: null, percent: 100, failed: 1 },
};
const RUN_DOWNLOADED: SetupRunStatus = {
    ...RUN, state: 'failed', text: 'Setup stopped',
    components: { server: 'done', backend: 'done', agent: 'done' },
    models: DONE_ROWS.map((m) => ({ ...m, state: 'ready' as const })),
    overall: { bytes_done: 6.3e9, bytes_total: 6.3e9, speed_bps: 0, eta_s: null, percent: 100, failed: 0 },
};
const RUN_LONG: SetupRunStatus = {
    ...RUN,
    models: [row(QWEN_ID, ['chat', 'vision'], 'downloading', 7.6e9, 23.3e9)],
    overall: { bytes_done: 7.6e9, bytes_total: 23.3e9, speed_bps: 0, eta_s: null, percent: 32, failed: 0 },
};
const RUN_TESTING: SetupRunStatus = {
    ...RUN, state: 'verifying', models: DONE_ROWS,
    tests: [test('server', 'passed', { seconds: 1 }), test('chat', 'passed', { subject: GEMMA_ID, seconds: 14 }), test('vision', 'running', { subject: GEMMA_ID })],
};
const failedTests = (kind: NonNullable<SetupTest['kind']>, error: string): SetupRunStatus => ({
    ...RUN, state: 'failed', error, models: DONE_ROWS,
    tests: [test('server', 'passed', { seconds: 1 }), test('chat', 'failed', { subject: GEMMA_ID, kind, error })],
});
const LONG_ERROR = 'llama-server stopped with exit code 3221225477 while loading C:\\Users\\you\\.cache\\huggingface\\hub\\models--amd--a-very-long-repository-name\\snapshots\\0123456789abcdef\\model-00001-of-00002.gguf';
const RUN_TEST_LONG: SetupRunStatus = {
    ...failedTests('broken', LONG_ERROR),
    tests: [test('server', 'passed', { seconds: 1 }), test('chat', 'failed', { subject: QWEN_ID, kind: 'broken', error: LONG_ERROR })],
};
const RUN_OPTIONAL_FAILED: SetupRunStatus = {
    ...RUN, state: 'verifying', models: DONE_ROWS,
    tests: [
        test('chat', 'passed', { subject: GEMMA_ID, seconds: 14 }),
        test('speech', 'failed', { subject: SPEECH.id, kind: 'broken', error: 'The test sound came back empty.' }),
        test('agent', 'running'),
    ],
};
const NPU_CHAT_FAILED = "Gemma 4 E4B NPU loads on this PC's NPU, but GAIA's test chat on it got no answer. Test again, or choose another chat model. The setup report has the details.";
const RUN_AGENT_FAILED: SetupRunStatus = {
    ...RUN, state: 'failed', error: NPU_CHAT_FAILED, models: DONE_ROWS,
    tests: [
        test('server', 'passed', { seconds: 1 }),
        test('chat', 'passed', { subject: NPU.id, seconds: 9 }),
        test('agent', 'failed', { subject: NPU.id, kind: 'agent', error: NPU_CHAT_FAILED, seconds: 31 }),
    ],
};
const NATIVE_SAID = 'gaiacpp exited before answering: unknown option --ctx.';
const RUN_NATIVE_FAILED: SetupRunStatus = {
    ...RUN, state: 'failed', error: NATIVE_SAID, models: DONE_ROWS,
    tests: [
        test('server', 'passed', { seconds: 1 }),
        test('chat', 'passed', { subject: GEMMA_ID, seconds: 9 }),
        test('agent', 'failed', { subject: GEMMA_ID, kind: 'agent', agent: 'gaiacpp', agent_error: NATIVE_SAID, error: NATIVE_SAID, seconds: 4 }),
    ],
};
const NATIVE_MISSING = 'gaiacpp is chosen as the agent but it is not installed on this PC (looked in: /Users/Shared/GAIA demo/.gaia/bin/gaiacpp).';
const RUN_NATIVE_MISSING: SetupRunStatus = {
    ...RUN_NATIVE_FAILED, error: NATIVE_MISSING,
    tests: RUN_NATIVE_FAILED.tests!.map((r) => (r.job === 'agent' ? { ...r, error: NATIVE_MISSING, agent_error: NATIVE_MISSING, agent_problem: { code: 'gaiacpp_missing' as const, detail: NATIVE_MISSING } } : r)),
};
const RUN_READY: SetupRunStatus = { ...RUN, state: 'ready', text: 'GAIA is ready', chat_model: GEMMA_ID, models: DONE_ROWS.map((m) => ({ ...m, state: 'ready' as const })) };

const SERVER_RUNNING: SetupRunStatus = { state: 'running', server_only: true, text: 'Starting the local model server', steps: [], log_tail: [] };
const SERVER_FAILED: SetupRunStatus = {
    state: 'failed', server_only: true, steps: [], log_tail: [],
    error: "Your Lemonade Server at 127.0.0.1:9 isn't answering.",
    problem: { kind: 'server_unreachable', message: "Your Lemonade Server at 127.0.0.1:9 isn't answering.", start: 'Start Lemonade Server from the Lemonade tray icon.', use_gaia: true },
};

const HARDWARE: PreflightReport = {
    os: 'Windows 11 Pro', detected_platform: 'windows', ram_gb: 128, disk_free_gb: 25, npu_detected: true, gpu_name: 'AMD Radeon 8060S', gpu_vram_gb: 16,
    lemonade_running: true, tier: 'full', recommended_profile: 'gaia', recommended_model: GEMMA_ID, required_disk_gb: 30, required_memory_gb: 8,
    compatible: true, blockers: [], warnings: [],
};
const HARDWARE_TWO_GPUS: PreflightReport = { ...HARDWARE, npu_detected: false, gpu_name: 'AMD Radeon PRO W7900', gpu_names: ['AMD Radeon PRO W7900', 'AMD Radeon PRO W7800'], gpu_vram_gb: 48 };
const HARDWARE_BLOCKED: PreflightReport = {
    ...HARDWARE, disk_free_gb: 4, tier: 'insufficient', compatible: false,
    blockers: ['Needs 30 GB of disk; 4 GB free.'], warnings: ['Low memory: close other apps before you start.'],
};

const THEIRS = {
    lemonadeTarget: {
        mode: 'gaia', saved_mode: null, source: 'gaia', base_url: null, saved_base_url: null, api_key_stored: false, offer: true,
        env_url_ignored: null, gaia_installed: true,
        what_gaia_does: "GAIA downloads and runs its models on your server. It leaves your server's settings and your own models as they are.",
    },
    lemonadeDetect: { found: { url: 'http://localhost:13305/api/v1', version: '2026.44.1', minimum: '10.7.0', status: 'ok' as const, message: '' }, unchecked: [] },
} satisfies FakeClientData;

const providers = (localOnly: boolean): NonNullable<FakeClientData['providers']> => {
    const blocked = localOnly;
    return {
        providers: [
            { id: 'local', name: 'Local', remote: false, privacy_notice: '', configured: true, blocked: false },
            { id: 'fireworks', name: 'Fireworks AI', remote: true, privacy_notice: '', configured: false, blocked },
            { id: 'amd', name: 'AMD LLM Gateway', remote: true, privacy_notice: '', configured: false, blocked },
        ],
        lemonade_error: null,
    };
};

const GETTABLE = { installed: false, size_bytes: 9_400_000, can_download: true };
/** An older PC with Full-featured in use, and gaiacpp not on it but offered for download. */
export const OLD_PC_AGENTS: AgentPrograms = { ...withAgent(TWO_AGENTS, GETTABLE), current: 'gaiapy' };

export const COMMON: FakeClientData = {
    setupPlan: PLAN,
    setupStatus: { state: 'idle' },
    gpuMemory: NO_GPU,
    preflight: HARDWARE,
    lemonadeTarget: {
        mode: 'gaia', saved_mode: 'gaia', source: 'config', base_url: null, saved_base_url: null, api_key_stored: false, offer: false,
        env_url_ignored: null, gaia_installed: true, what_gaia_does: '',
    },
    lemonadeDetect: { found: null, unchecked: [] },
    providers: providers(false),
    cloudPrices: {
        fireworks: {
            provider: 'fireworks', source: 'Fireworks list price', note: null,
            models: [{ model: 'qwen', name: 'Qwen3.6', rank: 1, note: null, price: { input_per_million: 0.5, cached_input_per_million: 0.1, output_per_million: 3, source: 'list price' } as never }],
        },
        amd: { provider: 'amd', models: [], source: null, note: 'Prices are set by the organization that runs the gateway.' },
    },
    activeModel: { provider: 'local', model: GEMMA_ID, display_name: 'Gemma', label: 'Gemma', remote: false, is_default: true, downloaded: true },
    start: {
        cards: [
            { skill: 'research-report', title: 'Research a topic', note: 'A cited report from the web', prompt: 'Research: ', needs_input: true },
            { skill: 'check-in', title: 'Check in', note: 'Pick up where you left off', prompt: 'Good morning.', needs_input: false },
        ],
        working_folder: { path: '/home/you', name: 'you', gaia_folder: false, choosable: true },
    },
};

const START_CARDS: NonNullable<FakeClientData['start']> = {
    cards: [
        { skill: 'research-report', title: 'Research a topic', note: 'A cited report from the web', prompt: 'Research and write a short cited report on: ', needs_input: true },
        { skill: 'coding', title: 'Work on code', note: 'In budget-app', prompt: 'Look around budget-app and tell me what this project does.', needs_input: false },
        { skill: 'summarize', title: 'Summarize something', note: 'A document, transcript or email', prompt: 'Summarize this: ', needs_input: true },
        { skill: 'example-new', title: 'Plan my week', note: 'A skill the app has no translation for', prompt: 'Plan my week.', needs_input: false },
    ],
    working_folder: { path: '/home/you', name: 'you', gaia_folder: false, choosable: true },
};
type Step = 'check' | 'plan' | 'gpu' | 'models' | 'key' | 'agent' | 'download' | 'test' | 'ready';
const MODELS_FOLDER = '/Users/Shared/GAIA demo/huggingface/hub';
const MODELS_FOLDER_TYPED = '/Users/Shared/GAIA demo/Downloads';
// As the PC words it for a folder with no models in it.
const MODELS_FOLDER_EMPTY = new GaiaApiError(422, `No Lemonade models are in ${MODELS_FOLDER_TYPED}. Choose the folder that holds folders named models--…: usually .cache/huggingface/hub in your home folder, or the hub folder inside the one HF_HOME names.`);
const scene = (step: Step, data: FakeClientData = {}, extra: Pick<SetupScene, 'shell' | 'confirm' | 'chip' | 'queued' | 'offer' | 'modelsFolder' | 'agentCompareOpen' | 'agentWait' | 'keyAccepted'> = {}): SetupScene => {
    const screened = step === 'gpu' || step === 'models' || step === 'key' || step === 'agent';
    const stage: SetupStage = screened ? 'plan' : step;
    return { stage, screen: screened ? step : undefined, data, ...extra };
};

/** Every (step, state) the gallery can show; the key is `step/state`, and `default` is a step's plain state. */
export const SETUP_SCENES: Record<string, SetupScene> = {
    'check/blocked': scene('check', { preflight: HARDWARE_BLOCKED }),
    'check/failed': scene('check', { setupPlan: PLAN_COLD, setupStatus: SERVER_FAILED }),
    'check/found': scene('check'),
    // FR-MODELS-16: "Use models already on your PC" opened: the note, the folder's path typed on the phone, Use this folder.
    'check/models-folder': scene('check', {}, { modelsFolder: {} }),
    // FR-MODELS-16: a folder already chosen: where GAIA keeps its models, and Go back to the usual folder.
    'check/models-folder-custom': scene('check', { setupPlan: { ...PLAN, lemonade: { ...PLAN.lemonade, models_folder: MODELS_FOLDER } } }),
    // FR-MODELS-16: a folder the PC can't use: our sentence, the PC's reason under it, the path kept.
    'check/models-folder-invalid': scene('check', { modelsFolderError: MODELS_FOLDER_EMPTY }, { modelsFolder: { path: MODELS_FOLDER_TYPED, submit: true } }),
    'check/offer': scene('check', THEIRS),
    // FR-CHECK-03: "Use the one I have" picked; one that needs its key; the confirm sheet Continue opens; and after
    // `#tap=own-server-confirm` the one sentence the PC's failed check gets.
    'check/offer-mine': scene('check', THEIRS, { offer: { pick: 'external' } }),
    'check/offer-needs-key': scene('check', { ...THEIRS, lemonadeDetect: { found: { ...THEIRS.lemonadeDetect.found, status: 'needs_key' as const }, unchecked: [] } }, { offer: { pick: 'external' } }),
    'check/offer-confirm': scene('check', THEIRS, { offer: { pick: 'external', confirming: true } }),
    'check/offer-failed': scene('check', { ...THEIRS, serverChangeError: new GaiaApiError(422, "GAIA couldn't use a Lemonade Server at that address.") }, { offer: { pick: 'external', confirming: true } }),
    // FR-PLAN-10: the Found list on a model server elsewhere, with every GPU named.
    'check/found-remote': scene('check', { setupPlan: PLAN_REMOTE, preflight: HARDWARE_TWO_GPUS }),
    'check/running': scene('check', { setupPlan: PLAN_COLD, setupStatus: SERVER_RUNNING }),
    'chip/failed': scene('download', { setupStatus: RUN_VERIFY_FAILED }, { chip: true }),
    'chip/moving': scene('download', { setupStatus: RUN }, { chip: true }),
    'confirm/low-disk': scene('plan', { setupPlan: PLAN_SHORT }, { confirm: 'low-disk' }),
    'confirm/no-fit-many': scene('plan', {}, { confirm: 'no-fit-many' }),
    'confirm/no-fit-one': scene('plan', {}, { confirm: 'no-fit-one' }),
    'confirm/no-fit-tight': scene('plan', {}, { confirm: 'no-fit-tight' }),
    'confirm/server-low-disk': scene('download', { setupStatus: RUN_VERIFY_FAILED }, { confirm: 'server-low-disk' }),
    'confirm/server-no-fit': scene('plan', {}, { confirm: 'server-no-fit' }),
    'download/agent-failed': scene('download', { setupStatus: RUN_AGENT_COMPONENT_FAILED }),
    'download/bundled': scene('download', {
        setupStatus: RUN_PARTS,
        setupPlan: { ...PLAN, components: COMPONENTS.map((c) => (c.id === 'server' ? { ...c, source: 'the GAIA installer', bundled: true } : c)) },
    }),
    'download/failed': scene('download', { setupStatus: RUN_ROW_FAILED }),
    'download/failed-waiting': scene('download', { setupStatus: RUN_ROW_FAILED_WAITING }),
    'download/finish': scene('download', { setupStatus: RUN_DOWNLOADED }),
    'download/finish-cancelled': scene('download', { setupStatus: { ...RUN_DOWNLOADED, state: 'cancelled' } }),
    // FR-KEY-02: after a key was accepted on the key screen, the cloud model answers while the local models download.
    'download/key-accepted': scene('download', { setupStatus: RUN, activeModel: { provider: 'fireworks', model: 'fireworks.kimi-k2', display_name: 'Kimi K2', label: 'Kimi K2', remote: true, provider_name: 'Fireworks AI', is_default: false, downloaded: true } }, { keyAccepted: true }),
    'download/long': scene('download', { setupStatus: RUN_LONG, setupPlan: PLAN_LONG }),
    'download/lost': scene('download', { setupStatuses: [RUN, new GaiaNetworkError('http://127.0.0.1:4217/api/setup/status', new Error('Network request failed'))] }),
    'download/parts': scene('download', { setupStatus: RUN_PARTS }),
    'download/optional-added': scene('download', { setupStatus: RUN }, { queued: [SPEECH.id, IMAGES.id] }),
    // FR-DL-06: a failed row (Retry, Skip this model) beside a cancelled one (Resume) once nothing is moving.
    'download/row-actions': scene('download', { setupStatus: RUN_ROW_ACTIONS }),
    'download/running': scene('download', { setupStatus: RUN }),
    'download/verify-failed': scene('download', { setupStatus: RUN_VERIFY_FAILED }),
    'gate/again': scene('check', {}, { shell: { again: true } }),
    'gate/check': scene('check', {}, { shell: {} }),
    'gate/check-running': scene('check', { setupPlan: PLAN_COLD, setupStatus: SERVER_RUNNING }, { shell: {} }),
    'gate/download': scene('download', { setupStatus: RUN }, { shell: {} }),
    'gate/interrupted': scene('plan', { setupStatuses: [RUN, { state: 'idle' }] }, { shell: {} }),
    'gate/locked': scene('download', { setupStatus: RUN }, { shell: { viewing: 'check' } }),
    'gate/resume': scene('check', { setupPlan: PLAN_PARTIAL }, { shell: {} }),
    'gpu/default': scene('gpu', { gpuMemory: GPU }),
    'gpu/keep': scene('gpu', { gpuMemory: GPU_KEEP }),
    'key/default': scene('key'),
    'key/no-key': scene('key', { lemonadeTarget: { ...COMMON.lemonadeTarget!, source: 'gaia' } }),
    // FR-AGENT-01, an older PC: gaiacpp that its release can't download: dimmed, Not installed, and why under it.
    'models/agent-blocked': scene('models', {
        agentPrograms: withAgent(OLD_PC_AGENTS, { can_download: false, size_bytes: null, unavailable_reason: 'No gaiacpp build for this GAIA release.', unavailable_code: 'no_release' }),
    }),
    // FR-AGENT-02, an older PC: "Compare the two" open under the agent rows; gaiacpp is not downloaded yet, so its note says it downloads after Continue.
    'models/agent-compare': scene('models', { agentPrograms: OLD_PC_AGENTS }, { agentCompareOpen: true }),
    'models/all-present': scene('models', { setupPlan: PLAN_PRESENT }),
    'models/default': scene('models'),
    // An older PC: the plan names the agent, with a way to change it.
    'plan/old-pc': scene('plan', { agentPrograms: OLD_PC_AGENTS }),
    // FR-AGENT-03, an older PC: after Continue with gaiacpp picked, its download failed (Details, Retry, Carry on with gaiapy) or the PC restarted and dropped it.
    'plan/agent-failed': scene('plan', { agentPrograms: OLD_PC_AGENTS }, { agentWait: 'failed' }),
    'plan/agent-interrupted': scene('plan', { agentPrograms: OLD_PC_AGENTS }, { agentWait: 'interrupted' }),
    // FR-MODELS-16: models another Lemonade on this PC already holds read "On this PC, checked during setup"; the folder itself is chosen under the checks (`check/models-folder`).
    'models/found': scene('models', { setupPlan: PLAN_FOUND }),
    'models/disk-short': scene('models', { setupPlan: PLAN_SHORT }),
    'models/long': scene('models', { setupPlan: PLAN_LONG }),
    'models/npu-reads-images': scene('models', { setupPlan: PLAN_NPU_READS_IMAGES }),
    'models/npu-not-ready': scene('models', { setupPlan: PLAN_NPU_NOT_READY }),
    'models/npu-unusable': scene('models', { setupPlan: PLAN_NPU_UNUSABLE }),
    'models/remote': scene('models', { setupPlan: PLAN_REMOTE, preflight: HARDWARE_TWO_GPUS, imageSettings: { model: 'SDXL-Turbo' } as never }),
    'models/tight': scene('models', { setupPlan: PLAN_TIGHT }),
    'models/untested-no-vision': scene('models', { setupPlan: PLAN_NO_VISION }),
    'plan/default': scene('plan'),
    'plan/disk-short': scene('plan', { setupPlan: PLAN_SHORT }),
    'plan/local-only': scene('plan', { providers: providers(true) }),
    'plan/remote': scene('plan', { setupPlan: PLAN_REMOTE, preflight: HARDWARE_TWO_GPUS }),
    'plan/tight': scene('plan', { setupPlan: PLAN_TIGHT }),
    'plan/long': scene('plan', { setupPlan: PLAN_LONG }),
    'ready/cards': scene('ready', { setupStatus: RUN_READY, setupPlan: PLAN_DONE, start: START_CARDS }),
    'ready/default': scene('ready', { setupStatus: RUN_READY, setupPlan: PLAN_DONE }),
    'agent/cloud': scene('agent', { agentPrograms: OLD_PC_AGENTS }),
    // The agent's own test failed: Test again. Where the program is missing, Download again. On an older PC both also offer Full-featured.
    'test/failed-native': scene('test', { setupStatus: RUN_NATIVE_FAILED }),
    'test/failed-native-missing': scene('test', { setupStatus: RUN_NATIVE_MISSING, agentPrograms: withAgent(ONE_AGENT, GETTABLE) }),
    'test/failed-native-old-pc': scene('test', { setupStatus: RUN_NATIVE_FAILED, agentPrograms: TWO_AGENTS }),
    'test/failed-native-missing-old-pc': scene('test', { setupStatus: RUN_NATIVE_MISSING, agentPrograms: withAgent(TWO_AGENTS, GETTABLE) }),
    'test/failed-agent': scene('test', { setupStatus: RUN_AGENT_FAILED }),
    'test/failed-broken': scene('test', { setupStatus: failedTests('broken', 'The model file looks damaged.') }),
    'test/failed-memory': scene('test', { setupStatus: failedTests('memory', 'Not enough free memory to load the model.') }),
    'test/long': scene('test', { setupStatus: RUN_TEST_LONG, setupPlan: PLAN_LONG }),
    'test/optional-failed': scene('test', { setupStatus: RUN_OPTIONAL_FAILED }),
    'test/running': scene('test', { setupStatus: RUN_TESTING }),
};

/** The fake PC for a scene: the same data on every step, with the scene's own answers over it. */
export function setupSceneClient(found: SetupScene): GaiaClient {
    return createFakeClient({ ...COMMON, ...found.data });
}

/** The wait before the setup check has answered; `?state=` of `/dev/boot`. */
export const BOOT_STATES = ['starting', 'upgrading'] as const;
