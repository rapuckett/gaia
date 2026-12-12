// Copyright(C) 2026 Advanced Micro Devices, Inc. All rights reserved.
// SPDX-License-Identifier: MIT

import type { GpuMemoryPending, SetupRunStatus } from '@webui/types';

import { GaiaApiError } from '@/api/errors';
import type { FakeClientData } from '@/api/fake';
import type { GpuMemoryStatus, SetupPlan } from '@/api/client.types';

import { COMMON, GPU, SETUP_SCENES, type SetupScene } from './devScenes';

const fromScene = (key: string): FakeClientData => {
    const found = SETUP_SCENES[key];
    if (!found) throw new Error(`devScenesB builds on the "${key}" scene, which devScenes no longer has.`);
    return found.data;
};

const plan = (data: FakeClientData): SetupPlan => {
    if (!data.setupPlan) throw new Error('devScenesB needs a scene that carries a setup plan.');
    return data.setupPlan;
};

const run = (data: FakeClientData): SetupRunStatus => {
    if (!data.setupStatus) throw new Error('devScenesB needs a scene that carries a setup run.');
    return data.setupStatus;
};

const pending = (state: GpuMemoryPending['state'], source: GpuMemoryPending['source'] = 'guided'): GpuMemoryPending => ({
    setting_gb: 32, previous_setting_gb: 16, source, recorded_at: '2026-11-16T10:00:00Z', state,
});

const GPU_RESTART: GpuMemoryStatus = { ...GPU, pending: pending('restart_required') };
const GPU_TOOK_EFFECT: GpuMemoryStatus = {
    ...GPU, gpu_gb: 32, cpu_gb: 96, setting: { name: 'Variable Graphics Memory', current_gb: 32, min_gb: 4, max_gb: 96 }, pending: pending('took_effect'),
};
const GPU_NOT_APPLIED: GpuMemoryStatus = { ...GPU, pending: pending('not_applied') };
const GPU_LINUX: GpuMemoryStatus = {
    ...GPU, os: 'linux', method: 'guided', method_reason: 'On Linux this is set on the kernel command line.', setting: undefined,
    guided_value: '8388608',
    guided_steps: [
        "Run: echo 'options ttm pages_limit=8388608' | sudo tee /etc/modprobe.d/ttm.conf",
        'Rebuild the boot image. Ubuntu: sudo update-initramfs -u · Fedora: sudo dracut --regenerate-all -f',
        'Restart your PC, then come back here. GAIA reads the new split.',
    ],
};

const READY = fromScene('ready/default');
const READY_PLAN = plan(READY);
const READY_RUN = run(READY);
const SKIPPED_IDS = ['Whisper-Large-v3-Turbo', 'kokoro-v1'];
const READY_NOT_INSTALLED: FakeClientData = {
    ...READY,
    setupPlan: { ...READY_PLAN, catalog: (READY_PLAN.catalog ?? []).map((e) => (SKIPPED_IDS.includes(e.id) ? { ...e, planned: true, skipped: true } : e)) },
    setupStatus: {
        ...READY_RUN,
        models: [
            ...(READY_RUN.models ?? []),
            ...SKIPPED_IDS.map((id) => ({
                id, roles: [], state: 'skipped' as const, bytes_done: 0, bytes_total: 0, speed_bps: 0, eta_s: null, error: null,
                error_kind: null, can_retry: false, retrying_until: null, downloaded_before_gb: null,
            })),
        ],
    },
};
const READY_TEST_FAILED: FakeClientData = {
    ...READY,
    setupStatus: {
        ...READY_RUN,
        tests: [
            { job: 'chat', subject: READY_RUN.chat_model ?? null, state: 'passed', error: null, kind: null, seconds: 14 },
            { job: 'speech', subject: SKIPPED_IDS[0], state: 'failed', error: 'The test sound came back empty.', kind: 'broken', seconds: 3 },
        ],
    },
};

const DOWNLOAD_FAILED = fromScene('download/failed');
const DOWNLOAD_FAILED_RUN = run(DOWNLOAD_FAILED);
const DOWNLOAD_LOGS: SetupRunStatus = {
    ...DOWNLOAD_FAILED_RUN,
    logs: {
        check: ['Reading this PC', 'Found AMD Radeon(TM) 8060S Graphics, 16.0 GB for the GPU', 'Model server answers at http://127.0.0.1:13305/api/v1'],
        download: [
            'Downloading user.embeddinggemma-300m-GGUF',
            'user.embeddinggemma-300m-GGUF: 100%',
            'Downloading Gemma-4-E4B-it-GGUF',
            'Gemma-4-E4B-it-GGUF: 33%',
            'Connection reset by peer',
        ],
    },
};

const extraRow = (state: 'downloading' | 'cancelled'): NonNullable<SetupRunStatus['models']>[number] => ({
    id: 'Whisper-Large-v3-Turbo', roles: ['speech'], state, bytes_done: 0.6e9, bytes_total: 1.6e9, speed_bps: 0, eta_s: null, error: null,
    error_kind: null, can_retry: false, retrying_until: null, downloaded_before_gb: null,
});
const EXTRAS_LEFT: FakeClientData = {
    ...DOWNLOAD_FAILED,
    setupStatus: {
        ...DOWNLOAD_FAILED_RUN,
        state: 'cancelled',
        text: 'Setup stopped',
        components: { server: 'done', backend: 'done', agent: 'done' },
        models: [...(READY_RUN.models ?? []), extraRow('cancelled')],
        overall: { bytes_done: 6.9e9, bytes_total: 7.9e9, speed_bps: 0, eta_s: null, percent: 87, failed: 0 },
    },
};
const READY_EXTRA_DOWNLOADING: FakeClientData = {
    ...READY,
    setupStatus: { ...READY_RUN, models: [...(READY_RUN.models ?? []), extraRow('downloading')] },
};

const SERVER_INSTALLING: SetupRunStatus = {
    state: 'running', server_only: true, text: 'Starting the local model server', steps: [], log_tail: [],
    components: { server: 'done', backend: 'active' }, percent: 45,
};
const CHECK_COLD = fromScene('check/running');

// FR-PLAN-11: GAIA's usual plan on a server elsewhere that lets only its admin key start models with GAIA's settings.
const REMOTE_PLAN: SetupPlan = { ...COMMON.setupPlan!, lemonade: plan(fromScene('plan/remote')).lemonade };
const REMOTE_TARGET = { ...COMMON.lemonadeTarget!, mode: 'external' as const, saved_mode: 'external' as const, base_url: 'http://192.168.1.40:13305', saved_base_url: 'http://192.168.1.40:13305', api_key_stored: true };
const REFUSED = 'HTTP 403: admin_required';
const TEST_REFUSED = run(fromScene('test/failed-broken'));
const DOWNLOAD_REFUSED = run(fromScene('download/verify-failed'));
const OTHER_URL = 'http://192.168.1.20:8000';
// Never a key-shaped string: the field masks it, and scenes are published.
const FAKE_KEY = '\u2022\u2022\u2022\u2022';

// FR-DL-13: a cloud-model setup whose memory model and its backend failed, or were turned off.
const EMBED_ID = 'user.embeddinggemma-300m-GGUF';
const CLOUD_LOCAL_FAILED: SetupRunStatus = {
    state: 'failed', text: 'Setup stopped', skip_chat_model: true, chat_model: null, steps: [], log_tail: [],
    components: { server: 'done', backend: 'failed', agent: 'done' },
    error: 'Could not download llama.cpp b6000 (vulkan): connection reset by peer',
    models: [],
};
const LOCAL_OFF_PLAN: SetupPlan = { ...COMMON.setupPlan!, catalog: (COMMON.setupPlan!.catalog ?? []).map((e) => (e.id === EMBED_ID ? { ...e, skipped: true, selected: false } : e)) };

const blockedPc = (): FakeClientData => ({ preflight: fromScene('check/blocked').preflight });

const withProviders = (changes: Record<string, object>): NonNullable<FakeClientData['providers']> => ({
    ...COMMON.providers!,
    providers: COMMON.providers!.providers.map((p) => ({ ...p, ...changes[p.id] })),
});

/** Setup states the first-run rows in batch B need: the blocked PC, GPU steps and results, logs, server install, gateway key and Ready notes. */
const UNTESTED_ENTRY = { ...COMMON.setupPlan!.catalog![0]!, id: 'user.loom-chat-GGUF', name: 'Loom chat model', recipe: 'loom', downloaded: true, planned: false, selected: false, recommended: false, gaia_model: false, backend_untested: true, size_gb: 0 };
const EXPERIMENTAL_ON_PLAN: SetupPlan = { ...COMMON.setupPlan!, experimental_backends: true, catalog: [...(COMMON.setupPlan!.catalog ?? []), UNTESTED_ENTRY] };

export const SETUP_SCENES_B: Record<string, SetupScene> = {
    // SET-ADV-25: Customize's Experimental backends switch off, and on with an untested-backend model tagged in the list.
    'models/experimental-off': { stage: 'plan', screen: 'models', data: { ...COMMON, setupPlan: { ...COMMON.setupPlan!, experimental_backends: false } } },
    'models/experimental-on': { stage: 'plan', screen: 'models', data: { ...COMMON, setupPlan: EXPERIMENTAL_ON_PLAN } },
    'check/installing': { stage: 'check', data: { ...CHECK_COLD, setupStatus: SERVER_INSTALLING } },
    // FR-PLAN-11: "Use a model server on another PC" from the start, while GAIA's own installs: open and empty; typed in;
    // and Connect's sheet up, where `#tap=own-server-confirm` shows the one sentence a phone gets for a failed check.
    'check/other-server': { stage: 'check', data: { ...CHECK_COLD, setupStatus: SERVER_INSTALLING }, otherServer: {} },
    'check/other-server-filled': { stage: 'check', data: { ...CHECK_COLD, setupStatus: SERVER_INSTALLING }, otherServer: { url: OTHER_URL, key: FAKE_KEY } },
    // A failed server check (422): the phone's own sentence, not the PC-only notice.
    'check/other-server-refused': {
        stage: 'check',
        data: { ...CHECK_COLD, setupStatus: SERVER_INSTALLING, serverChangeError: new GaiaApiError(422, "GAIA couldn't use a Lemonade Server at that address.") },
        otherServer: { url: OTHER_URL, key: FAKE_KEY, confirming: true },
    },
    // A PC that refuses this phone's server switch (403): the PC-only notice, in view under Connect.
    'check/other-server-pc-refused': {
        stage: 'check',
        data: { ...CHECK_COLD, setupStatus: SERVER_INSTALLING, serverChangeError: new GaiaApiError(403, 'HTTP 403: admin_required') },
        otherServer: { url: OTHER_URL, key: FAKE_KEY, confirming: true },
    },
    // FR-PLAN-11: the server refused GAIA's key; the Test step and the download row ask for its admin key.
    'test/admin-key': {
        stage: 'test',
        data: {
            setupPlan: REMOTE_PLAN, lemonadeTarget: REMOTE_TARGET,
            setupStatus: { ...TEST_REFUSED, error: REFUSED, tests: (TEST_REFUSED.tests ?? []).map((r) => (r.state === 'failed' ? { ...r, kind: 'refused' as const, error: REFUSED } : r)) },
        },
    },
    'download/admin-key': {
        stage: 'download',
        data: {
            setupPlan: REMOTE_PLAN, lemonadeTarget: REMOTE_TARGET,
            setupStatus: { ...DOWNLOAD_REFUSED, models: (DOWNLOAD_REFUSED.models ?? []).map((m) => (m.state === 'failed' ? { ...m, error_kind: 'refused' as const, error: REFUSED } : m)) },
        },
    },
    'download/logs': { stage: 'download', data: { ...DOWNLOAD_FAILED, setupStatus: DOWNLOAD_LOGS } },
    'gpu/guided-linux': { stage: 'plan', screen: 'gpu', data: { gpuMemory: GPU_LINUX } },
    'gpu/not-applied': { stage: 'plan', screen: 'gpu', data: { gpuMemory: GPU_NOT_APPLIED } },
    'gpu/restart': { stage: 'plan', screen: 'gpu', data: { gpuMemory: GPU_RESTART } },
    'gpu/took-effect': { stage: 'plan', screen: 'gpu', data: { gpuMemory: GPU_TOOK_EFFECT } },
    'key/gateway': {
        stage: 'plan', screen: 'key',
        data: {
            lemonadeTarget: { ...COMMON.lemonadeTarget!, source: 'gaia' },
            activeModel: { ...COMMON.activeModel!, provider: 'amd', model: 'gateway-model', display_name: 'Gateway model', label: 'Gateway model', remote: true, is_default: false },
        },
    },
    'key/gateway-down': {
        stage: 'plan', screen: 'key',
        data: {
            lemonadeTarget: { ...COMMON.lemonadeTarget!, source: 'gaia' },
            activeModel: { ...COMMON.activeModel!, provider: 'amd', model: 'gateway-model', display_name: 'Gateway model', label: 'Gateway model', remote: true, is_default: false },
            providers: withProviders({ amd: { network: { reachable: false } } }),
        },
    },
    'key/env': {
        stage: 'plan', screen: 'key',
        data: {
            lemonadeTarget: { ...COMMON.lemonadeTarget!, source: 'gaia' },
            providers: withProviders({ fireworks: { configured: true, key_source: 'environment', key_hint: '9c1e', env_var: 'FIREWORKS_API_KEY' } }),
        },
    },
    'key/env-unnamed': {
        stage: 'plan', screen: 'key',
        data: {
            lemonadeTarget: { ...COMMON.lemonadeTarget!, source: 'gaia' },
            providers: withProviders({ fireworks: { configured: true, key_source: 'environment', key_hint: '9c1e', env_var: null } }),
        },
    },
    'plan/blocked': { stage: 'plan', data: blockedPc() },
    'ready/gpu-now': { stage: 'ready', data: { ...READY, gpuMemory: GPU_TOOK_EFFECT } },
    'ready/gpu-restart': { stage: 'ready', data: { ...READY, gpuMemory: GPU_RESTART } },
    'ready/not-installed': { stage: 'ready', data: READY_NOT_INSTALLED },
    'ready/test-failed': { stage: 'ready', data: READY_TEST_FAILED },
    'download/extras-left': { stage: 'download', data: EXTRAS_LEFT },
    // FR-DL-13: "Finish without it" on a cloud run held back only by memory and search; Ready saying they're off;
    // and the key screen's "Also set up memory and document search on this PC" turned off.
    'download/cloud-local-failed': { stage: 'download', data: { setupStatus: CLOUD_LOCAL_FAILED } },
    'ready/local-missing': { stage: 'ready', data: { ...READY, setupPlan: LOCAL_OFF_PLAN, setupStatus: { ...READY_RUN, skip_chat_model: true, chat_model: 'fireworks.accounts/fireworks/models/kimi-k2p6' } } },
    'key/local-search-off': { stage: 'plan', screen: 'key', data: { setupPlan: LOCAL_OFF_PLAN, lemonadeTarget: { ...COMMON.lemonadeTarget!, source: 'gaia' } } },
    'ready/extra-downloading': { stage: 'ready', data: READY_EXTRA_DOWNLOADING },
};
