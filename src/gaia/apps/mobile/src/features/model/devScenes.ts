// Copyright(C) 2026 Advanced Micro Devices, Inc. All rights reserved.
// SPDX-License-Identifier: MIT

import type { ActiveModel, AgentInfo, LemonadeTarget, LocalModelStatus, ModelNeed, ResourceUsage, SetupCheck } from '@webui/types';

import { GaiaApiError } from '@/api/errors';
import { createFakeClient, type FakeClientData } from '@/api/fake';
import type { GaiaClient, WhatsNewHighlights } from '@/api/client.types';
import type { WhatsNewNote } from '@/features/whatsnew';
import type { FlagshipInstallState } from '@/data';

import type { ConsentAsk } from '@/state/cloudConsentPrompt';

import type { NeedPromptInitial } from './ModelNeededHost';
import { LOST_ACTIVE } from './lostScene';

/** What a model-server scene shows, and the state its component can't be tapped into. */
export interface ModelScene {
    view: 'sheet' | 'consent' | 'allowed' | 'need' | 'down' | 'resources' | 'agent' | 'error' | 'restore' | 'whatsnew';
    /** The list the What's new sheet shows. */
    whatsNew?: WhatsNewNote;
    data?: FakeClientData;
    sheet?: { confirming?: boolean };
    need?: ModelNeed;
    consent?: ConsentAsk;
    /** Provider names by id, as Settings > Privacy lists them. */
    allowed?: Record<string, string>;
    needInitial?: NeedPromptInitial;
    downAsked?: boolean;
    /** `press` taps "Use GAIA's own server" on open; `done` opens after a switch worked; `never` leaves the switch unanswered. */
    downSwitch?: 'press' | 'done' | 'never';
    agentState?: FlagshipInstallState;
    errorVariant?: 'window' | 'fill' | 'compact';
    /** What the switch to GAIA's own server throws. */
    switchError?: Error;
    /** The PC's choice of model server never answers. */
    targetPending?: boolean;
    /** The first status read never answers. */
    pending?: boolean;
}

const LOADED: LocalModelStatus = {
    state: 'loaded', active_model: 'Gemma-4-E4B-it-GGUF', active_display_name: 'Gemma 4 E4B', active_remote: false, model: 'Gemma-4-E4B-it-GGUF',
    display_name: 'Gemma 4 E4B', placement: { device: 'gpu', backend: 'vulkan', label: 'GPU · Vulkan', source: 'reported', warning: null }, ctx_size: 65536,
    memory: { source: 'AMD iGPU', total_gb: 16, free_gb: 6.4, model_gb: 5.9 }, memory_error: null, error: null, base_url: 'http://127.0.0.1:13305/api/v1',
    owner: 'gaia', busy: false, busy_reason: null, restarting: false, restart_error: null,
};
const model = (patch: Partial<LocalModelStatus>): FakeClientData => ({ localModel: { ...LOADED, ...patch } });

const STOPPED: Partial<LocalModelStatus> = {
    state: 'stopped', active_model: null, active_display_name: null, placement: null, ctx_size: null, memory: null, error: 'The model server is not answering.', error_cause: 'model_server_down',
};

const EXTERNAL: LemonadeTarget = {
    mode: 'external', saved_mode: 'external', source: 'config', base_url: 'http://192.168.1.20:13305/api/v1', saved_base_url: 'http://192.168.1.20:13305/api/v1',
    api_key_stored: false, gaia_installed: true, offer: false, what_gaia_does: '',
};
const other = (patch: Partial<FakeClientData> = {}): FakeClientData => ({ ...model({ ...STOPPED, owner: 'user' }), lemonadeTarget: EXTERNAL, ...patch });

const NEED_CHAT: ModelNeed = { job: 'chat', needed: true, model: { id: 'Gemma-4-E4B-it-GGUF', name: 'Gemma 4 E4B', size_gb: 5.97, source: 'huggingface.co/amd' }, disk_free_gb: 120 };

const ACTIVE_MODEL: ActiveModel = { provider: 'local', model: 'Gemma-4-E4B-it-GGUF', display_name: 'Gemma 4 E4B', label: 'Gemma 4 E4B', remote: false, is_default: true };
/** A failed restore as the PC sends one, with its parts. */
export const FAILED_RESTORE = {
    status: 'failed' as const,
    message: "Couldn't restore your last model, deepseek-v4p1-flash · Fireworks AI: it has no working key. Pick a model to continue.",
    model: 'deepseek-v4p1-flash · Fireworks AI',
    reason: 'it has no working key',
    reason_code: 'no_key',
};
const ACTIVE_RESTORE = (restore: NonNullable<ActiveModel['restore']>): ActiveModel => ({ ...ACTIVE_MODEL, restore });

const bars = (n: number) => Array.from({ length: 20 }, (_, i) => Math.round(n + ((i * 7) % 11) - 5));
const RESOURCES: ResourceUsage = {
    interval_ms: 1000, ready: true,
    cpu: { percent: 38, ghz: 3.6, history: bars(38) },
    memory: { used_bytes: 21e9, total_bytes: 64e9, percent: 33, history: bars(33) },
    devices: [
        { id: 'gpu0', name: 'AMD Radeon 8060S', kind: 'gpu', percent: 71, memory_used_bytes: 6e9, history: bars(71) },
        { id: 'npu0', name: 'AMD XDNA 2 NPU', kind: 'npu', percent: 12, memory_used_bytes: null, history: bars(12) },
    ],
    networks: [{ id: 'eth0', name: 'Ethernet', description: 'Realtek 2.5GbE', kind: 'ethernet', send_bps: 120_000, recv_bps: 2_400_000, send_history: [1, 2, 3], recv_history: [3, 2, 1] }],
};

const NO_FLAGSHIP: Partial<FakeClientData> = { agents: [] as AgentInfo[] };

const WHATS_NEW: WhatsNewHighlights = {
    version: '0.26.0',
    url: 'https://github.com/amd/gaia/releases/tag/v0.26.0',
    new: ['Add any OpenAI-compatible cloud provider from Settings', 'Read the release highlights once after an update'],
    fixed: ['Document Q&A no longer truncates long PDFs', 'The model list stays put while a download finishes'],
    more: 6,
};

const WHATS_NEW_EARLIER: WhatsNewHighlights = {
    version: '0.25.4',
    url: 'https://github.com/amd/gaia/releases/tag/v0.25.4',
    new: ['Pick the interface language in Settings'],
    fixed: ['Long model names no longer cut off in the picker'],
    more: 0,
};

const note = (releases: WhatsNewHighlights[], earlier = 0): WhatsNewNote => ({
    version: releases[0].version,
    releases,
    earlier,
    releases_url: 'https://github.com/amd/gaia/releases',
});

const FIREWORKS = { where: 'cloud', provider: 'fireworks', name: 'Fireworks AI', model: 'glm-5p2', network: null } as const;

export const MODEL_SCENES: Record<string, ModelScene> = {
    'consent-chat': { view: 'consent', consent: { key: 'scene', about: 'chat', place: FIREWORKS } },
    'consent-chat-unnamed': { view: 'consent', consent: { key: 'scene', about: 'chat', chat: { id: 'a', title: 'Quarterly reports' }, place: { where: 'cloud', provider: null, name: null, model: null, network: null } } },
    'consent-chat-no-policy': { view: 'consent', consent: { key: 'scene', about: 'chat', place: { where: 'cloud', provider: 'studio', name: 'Studio server', model: null, network: 'internet' } } },
    'consent-chat-network': { view: 'consent', consent: { key: 'scene', about: 'chat', place: { where: 'cloud', provider: 'studio', name: 'Studio server', model: 'qwen4-35b', network: 'local_network' } } },
    'consent-chat-this-pc': { view: 'consent', consent: { key: 'scene', about: 'chat', place: { where: 'cloud', provider: 'studio', name: 'Studio server', model: 'qwen4-35b', network: 'this_pc' } } },
    'consent-chat-added': { view: 'consent', consent: { key: 'scene', about: 'chat', chat: { id: 'a', title: 'Quarterly reports' }, place: { where: 'cloud', provider: 'studio', name: 'Studio server', model: 'qwen4-35b', network: null } } },
    'consent-chat-added-untitled': { view: 'consent', consent: { key: 'scene', about: 'chat', chat: { id: 'a', title: '' }, place: { where: 'cloud', provider: 'studio', name: 'Studio server', model: 'qwen4-35b', network: null } } },
    'consent-images': { view: 'consent', consent: { key: 'scene', about: 'chat', forImages: { answeredHere: true }, chat: { id: 'a', title: 'Quarterly reports' }, place: { ...FIREWORKS, model: null } } },
    'consent-images-two-clouds': { view: 'consent', consent: { key: 'scene', about: 'chat', forImages: { answeredHere: false }, chat: { id: 'a', title: 'Quarterly reports' }, place: { ...FIREWORKS, model: null } } },
    'consent-images-job': { view: 'consent', consent: { key: 'scene', about: 'job', forImages: { answeredHere: true }, place: { ...FIREWORKS, model: null } } },
    'consent-images-job-picked': { view: 'consent', consent: { key: 'scene', about: 'job', imagesPickedOnly: 'schedule', forImages: { answeredHere: true }, place: { ...FIREWORKS, model: null } } },
    'consent-images-job-picked-goal': { view: 'consent', consent: { key: 'scene', about: 'job', imagesPickedOnly: 'goal', forImages: { answeredHere: true }, place: { ...FIREWORKS, model: null } } },
    'consent-images-job-picked-automation': { view: 'consent', consent: { key: 'scene', about: 'job', imagesPickedOnly: 'automation', forImages: { answeredHere: true }, place: { ...FIREWORKS, model: null } } },
    'consent-images-job-picked-unnamed': { view: 'consent', consent: { key: 'scene', about: 'job', imagesPickedOnly: 'schedule', forImages: { answeredHere: true }, place: { where: 'cloud', provider: null, name: null, model: null, network: null } } },
    'consent-images-job-picked-network': { view: 'consent', consent: { key: 'scene', about: 'job', imagesPickedOnly: 'schedule', forImages: { answeredHere: true }, place: { where: 'cloud', provider: 'studio', name: 'Studio server', model: null, network: 'local_network' } } },
    'consent-images-job-picked-unknown': { view: 'consent', consent: { key: 'scene', about: 'job', imagesPickedOnly: 'goal', forImages: { answeredHere: true }, place: { where: 'unknown' } } },
    'consent-job-picked': { view: 'consent', consent: { key: 'scene', about: 'job', imagesPickedOnly: 'schedule', place: FIREWORKS } },
    'consent-job-picked-unnamed': { view: 'consent', consent: { key: 'scene', about: 'job', imagesPickedOnly: 'goal', place: { where: 'cloud', provider: null, name: null, model: null, network: null } } },
    'consent-images-unknown': { view: 'consent', consent: { key: 'scene', about: 'chat', forImages: { answeredHere: true }, chat: { id: 'a', title: 'Quarterly reports' }, place: { where: 'unknown' } } },
    'consent-images-unknown-files': { view: 'consent', consent: { key: 'scene', about: 'chat', forImages: { answeredHere: true, onlyFiles: true }, chat: { id: 'a', title: 'Quarterly reports' }, place: { where: 'unknown' } } },
    'consent-images-network': { view: 'consent', consent: { key: 'scene', about: 'chat', forImages: { answeredHere: true }, chat: { id: 'a', title: 'Quarterly reports' }, place: { where: 'cloud', provider: 'studio', name: 'Studio server', model: null, network: 'local_network' } } },
    'consent-images-unnamed': { view: 'consent', consent: { key: 'scene', about: 'chat', forImages: { answeredHere: false }, chat: { id: 'a', title: 'Quarterly reports' }, place: { where: 'cloud', provider: null, name: null, model: null, network: null } } },
    'consent-file': { view: 'consent', consent: { key: 'scene', about: 'file', adding: 'file', byPath: true, place: FIREWORKS } },
    'consent-again': { view: 'consent', consent: { key: 'scene', about: 'file', adding: 'file', byPath: true, again: true, place: FIREWORKS } },
    'consent-again-long': { view: 'consent', consent: { key: 'scene', about: 'file', adding: 'file', byPath: true, again: true, place: { where: 'cloud', provider: 'north', name: 'The Northern Regional Shared Inference Gateway for Partners', model: null, network: null } } },
    'consent-again-unnamed': { view: 'consent', consent: { key: 'scene', about: 'file', adding: 'file', byPath: true, again: true, place: { where: 'cloud', provider: null, name: null, model: null, network: null } } },
    'consent-folder': { view: 'consent', consent: { key: 'scene', about: 'file', adding: 'folder', byPath: true, place: FIREWORKS } },
    'consent-files-unnamed': { view: 'consent', consent: { key: 'scene', about: 'file', adding: 'files', place: { where: 'cloud', provider: null, name: null, model: null, network: null } } },
    'consent-file-unknown': { view: 'consent', consent: { key: 'scene', about: 'file', adding: 'file', place: { where: 'unknown' } } },
    'consent-folder-unknown': { view: 'consent', consent: { key: 'scene', about: 'file', adding: 'folder', place: { where: 'unknown' } } },
    'consent-files-unknown': { view: 'consent', consent: { key: 'scene', about: 'file', adding: 'files', place: { where: 'unknown' } } },
    'consent-chat-unknown': { view: 'consent', consent: { key: 'scene', about: 'chat', chat: { id: 'a', title: 'Quarterly reports' }, place: { where: 'unknown' } } },
    'consent-job': { view: 'consent', consent: { key: 'scene', about: 'job', place: FIREWORKS } },
    'consent-job-unknown': { view: 'consent', consent: { key: 'scene', about: 'job', place: { where: 'unknown' } } },
    'consent-allowed': { view: 'allowed', allowed: { fireworks: 'Fireworks AI', studio: 'Studio server' } },
    'consent-allowed-none': { view: 'allowed', allowed: {} },
    'agent-failed': { view: 'agent', data: NO_FLAGSHIP, agentState: { kind: 'failed', error: new Error('Not enough disk space to install the GAIA agent.') } },
    'agent-installing': { view: 'agent', data: NO_FLAGSHIP, agentState: { kind: 'installing', percent: 40 } },
    'agent-missing': { view: 'agent', data: NO_FLAGSHIP },
    'agent-no-build': { view: 'agent', data: { ...NO_FLAGSHIP, setupChecks: [{ ready: false, no_agent_build: true, steps: [] } as SetupCheck] } },
    'down-back': { view: 'down', data: model({ ...STOPPED, state: 'idle', error: null, error_cause: null }), downAsked: true },
    'down-switch': { view: 'down', data: other() },
    'down-switch-done': { view: 'down', data: other({ ...model({ ...STOPPED, state: 'idle', error: null, error_cause: null }), lemonadeTarget: { ...EXTERNAL, mode: 'gaia', source: 'gaia' } }), downSwitch: 'done' },
    'down-switch-env': { view: 'down', data: other({ lemonadeTarget: { ...EXTERNAL, source: 'env' } }) },
    'down-switch-failed': { view: 'down', data: other(), downSwitch: 'press', switchError: new GaiaApiError(500, 'Lemonade refused to start: port 13305 is in use.') },
    'down-switch-pc-only': { view: 'down', data: other({ serverChangeError: new GaiaApiError(403, 'Forbidden') }), downSwitch: 'press' },
    'down-switching': { view: 'down', data: other(), downSwitch: 'never' },
    'down-target-failed': { view: 'down', data: other({ lemonadeTarget: new GaiaApiError(500, 'Could not read the model server choice: config.json is locked.') }) },
    'down-target-loading': { view: 'down', data: other(), targetPending: true },
    'down-not-ours': { view: 'down', data: model({ ...STOPPED, owner: 'user' }) },
    'down-ours': { view: 'down', data: model(STOPPED) },
    'down-restart-error': { view: 'down', data: model({ ...STOPPED, restart_error: 'lemond exited with code 1: port 13305 is in use.' }) },
    'down-starting': { view: 'down', data: model({ ...STOPPED, restarting: true }), downAsked: true },
    'down-still-down': { view: 'down', data: model(STOPPED), downAsked: true },
    'error-compact': { view: 'error', errorVariant: 'compact' },
    'error-fill': { view: 'error', errorVariant: 'fill' },
    'error-window': { view: 'error', errorVariant: 'window' },
    'need-chat': { view: 'need', need: NEED_CHAT },
    'need-downloading': { view: 'need', need: NEED_CHAT, needInitial: { downloading: true, percent: 42 } },
    'need-failed': { view: 'need', need: NEED_CHAT, needInitial: { failed: true } },
    'need-low-disk': { view: 'need', need: { ...NEED_CHAT, job: 'vision', model: { ...NEED_CHAT.model!, name: 'Gemma 4 E4B (vision)', size_gb: 9.1 }, disk_free_gb: 4.2 } },
    'need-npu-images-off': { view: 'need', need: { job: 'vision', needed: false, model: null, disk_free_gb: null, off: 'npu' } },
    'need-starting': { view: 'need', need: NEED_CHAT, needInitial: { downloading: true, percent: null } },
    'whats-new': { view: 'whatsnew', whatsNew: note([WHATS_NEW]) },
    'whats-new-short': { view: 'whatsnew', whatsNew: note([{ ...WHATS_NEW, fixed: [], more: 0 }]) },
    'whats-new-several': { view: 'whatsnew', whatsNew: note([WHATS_NEW, WHATS_NEW_EARLIER], 3) },
    'restore-failed': { view: 'restore', data: { activeModel: ACTIVE_RESTORE(FAILED_RESTORE) } },
    'restore-lost': { view: 'restore', data: { activeModel: { ...LOST_ACTIVE, restore: { status: 'none', message: null } } } },
    'restore-moved': { view: 'restore', data: { activeModel: { ...ACTIVE_RESTORE({ status: 'none', message: null, moved_from: 'accounts/fireworks/models/kimi-k2-instruct', moved_to: 'accounts/fireworks/models/kimi-k2p6' }), provider: 'fireworks', model: 'accounts/fireworks/models/kimi-k2p6', display_name: 'Kimi K2.6', remote: true } } },
    'restore-ok': { view: 'restore', data: { activeModel: ACTIVE_RESTORE({ status: 'restored', message: 'Restored your saved model, Gemma 4 E4B.' }) } },
    'resources-full': { view: 'resources', data: { resources: RESOURCES } },
    'resources-reading': { view: 'resources', data: { resources: { interval_ms: 1000, ready: false } } },
    'resources-unreadable': { view: 'resources', data: { resources: { ...RESOURCES, devices: [], devices_error: 'GPU counters need Windows 11.' } } },
    'resources-error': { view: 'resources' },
    'sheet-checking': { view: 'sheet', pending: true },
    'sheet-cloud': { view: 'sheet', data: model({ active_remote: true, active_display_name: 'Claude Sonnet', state: 'idle', placement: null, memory: null }) },
    'sheet-confirm-reload': { view: 'sheet', data: model({ owner: 'user' }), sheet: { confirming: true } },
    'sheet-error': { view: 'sheet', data: model({ error: 'The model failed to load: out of memory.' }) },
    'sheet-idle': { view: 'sheet', data: model({ state: 'idle', memory: { source: 'AMD iGPU', total_gb: 16, free_gb: 14.2, model_gb: null } }) },
    'sheet-loaded': { view: 'sheet', data: model({}) },
    'sheet-loaded-answering': { view: 'sheet', data: model({ busy: true, busy_reason: 'request' }) },
    'sheet-memory-unknown': { view: 'sheet', data: model({ memory: null, memory_error: null }) },
    'sheet-npu': { view: 'sheet', data: model({ display_name: 'Gemma 4 E4B (NPU)', placement: { device: 'npu', backend: 'flm', label: 'NPU · FLM', source: 'reported', warning: null }, memory: { source: 'system memory', total_gb: 32, free_gb: 11, model_gb: 9.1 } }) },
    'sheet-placement-warning': { view: 'sheet', data: model({ placement: { device: 'cpu', backend: 'cpu', label: 'CPU', source: 'reported', warning: 'The model runs on the CPU, not the GPU, so answers will be slow.' } }) },
    'sheet-read-failed': { view: 'sheet' },
    'sheet-restart-error': { view: 'sheet', data: model({ restart_error: 'The model server did not come back after 30 s.' }) },
    'sheet-restarting': { view: 'sheet', data: model({ restarting: true }) },
    'sheet-stopped': { view: 'sheet', data: model(STOPPED) },
    'sheet-stopped-not-ours': { view: 'sheet', data: model({ ...STOPPED, owner: 'user' }) },
    'sheet-warming': { view: 'sheet', data: model({ state: 'warming', busy: true, busy_reason: 'warm_up' }) },
};

export function modelSceneClient(scene: ModelScene): GaiaClient {
    const client = createFakeClient({ ...scene.data });
    const pending = () => new Promise<never>(() => undefined);
    return {
        ...client,
        ...(scene.pending ? { getLocalModelStatus: pending } : {}),
        ...(scene.targetPending ? { getLemonadeTarget: pending } : {}),
        ...(scene.downSwitch === 'never' ? { setLemonadeTarget: pending } : {}),
        ...(scene.switchError ? { setLemonadeTarget: () => Promise.reject(scene.switchError) } : {}),
    };
}
