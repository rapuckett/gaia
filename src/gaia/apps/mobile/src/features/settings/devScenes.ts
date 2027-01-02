// Copyright(C) 2026 Advanced Micro Devices, Inc. All rights reserved.
// SPDX-License-Identifier: MIT

import { createFakeClient, FULL_HARNESS, harnessIn, ONE_AGENT, TWO_AGENTS, withAgent, type FakeClientData } from '@/api/fake';
import type { SetupPlan, SystemStatus } from '@webui/types';
import { tEn } from '@webui/i18n/translator';

import type { SkillsAddSeed } from '@/features/skills';
import type { AgentDownload, AgentProgram, AgentPrograms, RunMode, RunModesView, Automation, AutomationList, LinkAddResult, LinkPreview, LinkSkill, ContextChoice, EmbedderView, ThinkingChoice, Session, SkillInfo, DiscordStatus, GaiaClient, GatewayFields, CustomModelReport, ImageModel, ImageSettings, LocalModelStatus, GpuMemoryStatus, LemonadeTarget, MCPServerStatus, ModelServerInfo, ProviderModel, ProviderSummary, Settings, SpendingReport } from '@/api/client.types';
import { PC_ONLY_REFUSAL } from '@/api/constants';
import { GaiaApiError, GaiaNetworkError } from '@/api/errors';
import type { DevicePromptKind, DevicePromptNote, DevicePromptState } from '@/features/devices/devicePrompts';
import type { OwnServerSeed } from '@/features/settings/panes/advanced/LemonadeTarget';
import type { ContextCap } from '@webui/types/contextCap';
import { COMMON, GPU, OLD_PC_AGENTS, RUN } from '@/features/setup/devScenes';

import type { SpeechSettingsSeed } from '@/features/voice/speechSettingsScene';

import { LOST_ACTIVE } from '@/features/model/lostScene';

import type { SectionId } from './sections';

/** A settings pane on a fake PC: which section, and the anchor it opens on. */
export interface SettingsScene {
    section: Extract<SectionId, 'about' | 'advanced' | 'automations' | 'developer' | 'features' | 'general' | 'images' | 'memory' | 'messaging' | 'mode' | 'model' | 'permissions' | 'privacy' | 'setup' | 'skills' | 'voice'>;
    target?: string;
    gpuMemory: GpuMemoryStatus | Error;
    status?: FakeClientData['status'];
    /** The provider tab the Model pane opens on; local when unset. */
    provider?: string;
    /** More of the fake PC, over the common data. */
    data?: FakeClientData;
    /** Opens the Model pane on the success notice for this just-added model, with the Hugging Face section open. */
    addedModel?: string;
    /** Puts a device prompt in this state before the pane shows, as the PC's events or a refused request would. */
    prompt?: { kind: DevicePromptKind; action: string; state: DevicePromptState; note?: DevicePromptNote };
    /** Opens the cloud key field (with Replace already pressed when `replacing`), with `typed` in it and Connect pressed when `submit`. */
    keyEntry?: { replacing?: boolean; typed?: string; submit?: boolean; gateway?: GatewayFields };
    /** Opens Use my own server with this typed (the key masked), and its confirm sheet up when `confirming`. */
    ownServer?: OwnServerSeed;
    /** Opens the Model pane on Add provider, with this picked and typed (the key masked), and Add and connect pressed when `submit`. */
    addProvider?: { choice?: string; name?: string; baseUrl?: string; typed?: string; submit?: boolean };
    /** Opens the models search field with this text typed in. */
    search?: string;
    /** Opens this model's Details section expanded. */
    openDetails?: string;
    /** Opens with this tight model's Use question already asked. */
    tightUse?: string;
    /** Opens Add a model from Hugging Face with this link typed and its check still running. */
    checkPending?: string;
    /** Opens Add a model from Hugging Face with this link already checked. */
    customReport?: CustomModelReport;
    /** Opens the Messaging status with the just-paired line showing. */
    justPaired?: boolean;
    /** Messaging: fixture text typed as the bot token (Connect pressed when `submit`), the public-bot tip, the disconnect question up, or the PC having refused this phone's buttons. */
    discord?: { typed?: string; submit?: boolean; botPublic?: boolean; confirmDisconnect?: boolean; refused?: boolean };
    /** An action that never finishes, so its in-flight state stays on screen: tap its button (`#tap=model-download-<id>` or `#tap=model-use-<id>`). */
    hang?: 'download' | 'select';
    /** Client calls the scene answers itself (a hang or a PC refusal), over the fake's. */
    override?: Partial<GaiaClient>;
    /** Shows the "Back to {section}" link a deep link from that section gets (needs `target`). */
    from?: SectionId;
    /** Settings › Voice: the phone's speech languages and voices, with this language chosen (see SpeechScene); `ready` when unset. */
    speech?: SpeechSettingsSeed;
    /** Renders the pane inside the section's error boundary, with a pane that throws. */
    crash?: boolean;
    /** Model: Context size as a reload to this size leaves it when the model never reports back at it. */
    reloadUnconfirmed?: number;
    /** Advanced > Model server: the Experimental backends confirm sheet already up, or the switch as a refusing PC leaves it. */
    experimental?: 'confirm' | 'refused';
    /** Opens Permissions with the full-access confirm sheet already up. */
    confirmFullAccess?: boolean;
    /** Opens Automations already asking to remove the automation with this id. */
    confirmRemove?: string;
    /** Opens the Agent choice with "Compare the two" already open. */
    agentCompareOpen?: boolean;
    /** Opens Skills with the Add skills sheet already up. */
    skillsAdd?: boolean | SkillsAddSeed;
    /** Covers the screen as an English to Arabic pick would, with this platform's buttons, whatever the device is. */
    languageSwitch?: 'android' | 'ios';
    /** The language the cover is for; Arabic when unset. */
    languageSwitchTo?: string;
    /** The cover for a language changed in system Settings: Close only. */
    languageSwitchSystem?: boolean;
    /** The device's saved palette; scenes without one open on the default palette. */
    appearance?: { palette: 'default' | 'custom'; custom: { accent: string; base: string } };
}

const APPLY: GpuMemoryStatus = { ...GPU, os: 'linux', method: 'apply', method_reason: '', setting: { name: 'amdgpu.gttsize', current_gb: 16, min_gb: 4, max_gb: 96 } };

const PENDING: GpuMemoryStatus = {
    ...GPU,
    pending: { setting_gb: 32, previous_setting_gb: 16, source: 'guided', recorded_at: '2026-11-15T09:30:00Z', state: 'restart_required' },
};
const CHAT_MODEL = 'Gemma-4-E4B-it-GGUF';
const CONTEXT: ContextChoice = {
    model: CHAT_MODEL, display_name: 'Gemma 4 E4B', chosen: null, automatic: 65536, min: 4096, max_fit: 131072,
    options: [8192, 16384, 32768, 65536, 131072], loaded_ctx: 65536, memory_source: 'gpu', note: null,
};
const NO_LEVELS: ThinkingChoice = { model: CHAT_MODEL, display_name: 'Gemma 4 E4B', chosen: null, options: [] };
const THINK: ThinkingChoice = { model: CHAT_MODEL, display_name: 'Gemma 4 E4B', chosen: null, options: ['low', 'medium', 'high'] };
const thinkingScene = (choice: ThinkingChoice): SettingsScene => ({ section: 'model', gpuMemory: GPU, data: { thinking: { [CHAT_MODEL]: choice } } });
const CAP: ContextCap = { max_context_tokens: null, min: 4096, max: 1048576, options: [8192, 16384, 32768, 65536, 131072, 262144], note: null };
const capScene = (cap: Partial<ContextCap>, over: Partial<SettingsScene> = {}): SettingsScene => ({ section: 'model', gpuMemory: GPU, data: { contextCap: { ...CAP, ...cap } }, ...over });
const rejectCap = () => Promise.reject(new GaiaApiError(422, 'The context cap must be between 4,096 and 1,048,576 tokens.'));
const visionPlan = (vision: string | null): SetupPlan => ({
    ...COMMON.setupPlan!, vision_model: vision,
    catalog: (COMMON.setupPlan!.catalog ?? []).map((e) => (e.id === CHAT_MODEL || e.id === 'Qwen3.6-35B-A3B-GGUF' ? { ...e, downloaded: true } : e)),
});
const visionScene = (vision: string | null, over: Partial<SettingsScene> = {}): SettingsScene => ({ section: 'images', gpuMemory: GPU, data: { imageSettings: IMAGES, providerModels: CHAT_NAMES, setupPlan: visionPlan(vision) }, ...over });
const READ_ERROR = new GaiaApiError(500, 'GAIA could not read this PC’s graphics memory setting.');

const NOT_INSTALLED = {
    lemonade_running: false, lemonade_error: null, start_command: null, start_instruction: 'Run gaia init to install the model server.',
    model_loaded: null, embedding_model_loaded: false, disk_space_gb: 120, memory_available_gb: 40, initialized: false,
    context_size_sufficient: true, download_progress: null, expected_model_loaded: false, model_downloaded: null,
} as unknown as SystemStatus;

const model = (id: string, extra: Partial<ProviderModel> = {}): ProviderModel => ({
    id, display_name: id, context_length: null, downloaded: false, labels: [], rank: null, note: null, evidence: null,
    available: true, custom: false, price: null, recipe: null, size_gb: null, source_url: null, ...extra,
});
const HAVE = model('Gemma-4-E4B-it-GGUF', {
    display_name: 'Gemma 4 E4B', downloaded: true, state: 'loaded', fits: true, size_gb: 5.97,
    placement: { backend: 'vulkan', device: 'gpu', label: 'GPU (Vulkan)', source: 'reported', warning: null },
});
const WANT = model('Qwen3.6-35B-A3B-GGUF', { display_name: 'Qwen3.6 35B A3B', size_gb: 23.3, fits: true });
const WANT_SMALL = model('Llama-3.2-3B-Instruct-GGUF', { display_name: 'Llama 3.2 3B', size_gb: 2.1, fits: true });
const MANY = [HAVE, WANT, WANT_SMALL, ...['A', 'B', 'C', 'D', 'E'].map((n) => model(`Extra-${n}-GGUF`, { display_name: `Extra model ${n}`, size_gb: 1.5, fits: true }))];
const NEVER = model('Qwen3-Coder-480B-GGUF', { display_name: 'Qwen3 Coder 480B', size_gb: 290, available: false, unavailable_reason: 'needs 320 GB of memory' });
const MINE_CUSTOM = model('user.my-tuned-GGUF', {
    display_name: 'My tuned model', downloaded: true, custom: true, size_gb: 4.4, source_url: 'https://huggingface.co/me/my-tuned-GGUF',
});
const MINE_IN_USE = model('user.in-use-GGUF', { display_name: 'In-use custom model', downloaded: true, custom: true, size_gb: 3.2 });
const NPU_MODEL = model('gemma4-it-e4b-FLM', {
    display_name: 'Gemma 4 E4B (NPU)', recipe: 'flm', size_gb: 9.1, downloaded: true,
    placement: { backend: 'flm', device: 'npu', label: 'NPU', source: 'expected', warning: null },
    npu_problems: [
        { code: 'access', title: '', fix: '', params: { device: '/dev/accel/accel0', group: 'render' } },
        { code: 'memlock', title: '', fix: '', params: { limit: '8 MB', fix: 'apply' } },
    ],
});
const NPU_READY = { ...NPU_MODEL, npu_problems: undefined, evidence: '17/20 tasks · quality 4.4/5 · $0.00 per 20-task run' };
const FIREWORKS_MODELS = [
    model('fireworks.qwen3p6', {
        display_name: 'Qwen3.6', rank: 1, note: 'best overall, fastest', evidence: '18/20 tasks · quality 4.6/5 · $0.42 per 20-task run',
        price: { input_per_million: 0.5, cached_input_per_million: 0.1, output_per_million: 3, source: 'list price' },
    }),
    model('fireworks.kimi-k2', {
        display_name: 'Kimi K2', rank: 2, note: 'cheapest', evidence: '16/20 tasks · quality 4.2/5 · $0.31 per 20-task run',
        price: { input_per_million: 0.3, cached_input_per_million: 0.05, output_per_million: 1.5, source: 'list price' },
    }),
    model('fireworks.other-a', { display_name: 'Other model A' }),
    model('fireworks.other-b', { display_name: 'Other model B' }),
];

const providers = (fireworksConfigured: boolean): NonNullable<FakeClientData['providers']> => ({
    providers: [
        { id: 'local', name: 'Local', remote: false, privacy_notice: '', configured: true, blocked: false },
        { id: 'fireworks', name: 'Fireworks AI', remote: true, privacy_notice: tEn('providers.fireworks.notice'), configured: fireworksConfigured, blocked: false },
        { id: 'amd', name: 'AMD LLM Gateway', remote: true, privacy_notice: tEn('providers.amd.notice'), configured: false, blocked: false },
    ],
    lemonade_error: null,
});
const local = (models: ProviderModel[]): FakeClientData => ({ providerModels: { local: { provider: 'local', models } } });
const cloud = (models: ProviderModel[]): FakeClientData => ({ providers: providers(true), providerModels: { fireworks: { provider: 'fireworks', models } } });
const spent = (extra: Partial<SpendingReport>): SpendingReport => ({
    month: '2026-11', total_usd: 4.2, turns: 31, unpriced_turns: 0, unreported_turns: 0, limit_usd: null, state: 'no_limit', by_model: [], price_source: '', may_raise: false, ...extra,
});
const HF_URL = 'https://huggingface.co/amd/Demo-Chat-GGUF';
const HF_REPORT: CustomModelReport = {
    url: HF_URL, ok: true, error: null, display_name: 'Demo Chat', model_id: 'user.Demo-Chat-GGUF', size_gb: 3.4, file: 'Demo-Chat-Q4_K_M.gguf', quant: 'Q4_K_M',
    checks: [{ id: 'chat', label: 'Chat model', ok: true, detail: 'Has a chat template' }, { id: 'fit', label: 'Fits this PC', ok: true, detail: 'Needs 4.6 GB' }],
    warnings: [], variants: [],
};
const HF_VARIANTS = [
    { quant: 'Q4_K_M', file: 'Demo-Chat-Q4_K_M.gguf', size_gb: 3.4, fits: true, reason: null },
    { quant: 'Q8_0', file: 'Demo-Chat-Q8_0.gguf', size_gb: 6.1, fits: true, reason: null },
];
const HF_CHECKING: CustomModelReport = {
    ...HF_REPORT, ok: false, variants: HF_VARIANTS,
    checks: [{ id: 'chat', label: 'Chat model', ok: true, detail: 'Has a chat template' }, { id: 'fit', label: 'Fits this PC', ok: false, detail: 'Needs 64 GB' }],
};

const SPEECH: NonNullable<FakeClientData['speechSettings']> = {
    voice: 'af_heart', speed: 100, auto: false, min_speed: 50, max_speed: 200,
    voices: [
        { id: 'af_heart', name: 'Heart', accent: 'american', gender: 'female', quality: 'A' },
        { id: 'am_adam', name: 'Adam', accent: 'american', gender: 'male', quality: 'B' },
        { id: 'bf_emma', name: 'Emma', accent: 'british', gender: 'female', quality: 'A' },
    ],
};
const VOICE_SETTINGS: NonNullable<FakeClientData['voiceSettings']> = {
    language: null, asr_model: 'auto', turn_taking: 'hands_free', silence_ms: 700, status_updates: true, captions: false, wake_word: true, volume: 80, chime: true,
};
const voiceModels = (tts: boolean): NonNullable<FakeClientData['voiceStatus']>['models'] => [
    { id: 'Moonshine-Tiny-Streaming', purpose: 'transcription', downloaded: true, size_gb: 0.1 },
    { id: 'kokoro-v1', purpose: 'tts', downloaded: tts, size_gb: 0.3 },
];
const voiceData = (tts = true): Pick<FakeClientData, 'speechSettings' | 'voiceSettings' | 'voiceStatus'> => ({
    speechSettings: SPEECH,
    voiceSettings: VOICE_SETTINGS,
    voiceStatus: { asr_model: 'Moonshine-Tiny-Streaming', captions: false, language: 'en', models: voiceModels(tts), ready: tts, silence_ms: 700, speaks: true, status_updates: true, tts_model: 'kokoro-v1', turn_taking: 'hands_free', volume: 80, chime: true, wake_word: true },
});
const imageModel = (id: string, extra: Partial<ImageModel> = {}): ImageModel => ({
    id, recipe: null, downloaded: true, downloads_on_first_use: false, size_gb: null, default_size: '1280x720', default_steps: 9,
    sizes: ['512x512', '1024x1024', '1280x720', '720x1280'], ...extra,
});
const sdxlIdle = (download_progress?: ImageModel['download_progress']): ImageSettings => ({
    ...IMAGES, model: 'SDXL-Turbo',
    models: [imageModel('Z-Image-Turbo'), imageModel('SDXL-Turbo', { downloaded: false, size_gb: 6.46, ...(download_progress ? { download_progress } : {}) })],
});
const IMAGES: ImageSettings = {
    model: 'Z-Image-Turbo', size: null, steps: null, max_steps: 50, models: [imageModel('Z-Image-Turbo')],
    model_available: true, chat_model: CHAT_MODEL, chat_model_creates_images: true, pictures_turned_off: false,
};
const CHAT_NAMES: NonNullable<FakeClientData['providerModels']> = {
    local: { provider: 'local', models: [model(CHAT_MODEL, { display_name: 'Gemma 4 E4B (Multimodal)', downloaded: true })] },
};
const blockedProviders: NonNullable<FakeClientData['providers']> = {
    providers: [
        { id: 'local', name: 'Local', remote: false, privacy_notice: '', configured: true, blocked: false },
        { id: 'fireworks', name: 'Fireworks AI', remote: true, privacy_notice: tEn('providers.fireworks.notice'), configured: true, blocked: true },
    ],
    lemonade_error: null,
};

const EMBEDDER: EmbedderView = {
    device: 'gpu', chosen: false, default_device: 'gpu',
    options: [
        { device: 'npu', model: 'nomic-embed-text-v1.5-FLM', display_name: 'Nomic Embed Text v1.5 (NPU)', proven: false, present: false, available: false, reason: "its search results aren't reliable yet, so GAIA embeds on the GPU", downloaded: true },
        { device: 'gpu', model: 'nomic-embed-text-v2-moe-GGUF', display_name: 'Nomic Embed Text v2', proven: true, present: true, available: true, reason: null, downloaded: true },
    ],
};
const EMBEDDER_NPU_OK: EmbedderView = { ...EMBEDDER, options: [{ ...EMBEDDER.options[0]!, present: true, proven: true, available: true, reason: null }, EMBEDDER.options[1]!] };
const embedderScene = (embedder: EmbedderView, scene: Partial<SettingsScene> = {}): SettingsScene => ({
    section: 'memory', gpuMemory: GPU, data: { memorySettings: { memory_enabled: true, mcp_memory_enabled: false, system_discovery_consent: false }, memoryEmbedder: embedder, settings: SETTINGS }, ...scene,
});
const never = () => new Promise<never>(() => undefined);

const runChat = (model: string, display_name: string, provider: 'local' | 'fireworks', customized = false) => ({
    model, display_name, provider, provider_name: provider === 'fireworks' ? 'Fireworks AI' : null,
    default_model: customized ? 'fireworks.qwen3p6' : model, default_display_name: customized ? 'Qwen3.6' : display_name, customized,
});
const LOCAL_CAPS: RunMode['capabilities'] = [
    { id: 'vision', place: 'local', model: CHAT_MODEL, display_name: 'Gemma 4 E4B', unavailable: null, cloud_note: null, settings: null },
    { id: 'speech_to_text', place: 'local', model: 'Whisper-Large-v3-Turbo', display_name: 'Whisper Large v3 Turbo', unavailable: null, cloud_note: null, settings: null },
    { id: 'read_aloud', place: 'local', model: null, display_name: null, unavailable: 'platform', cloud_note: null, settings: 'voice' },
    { id: 'images', place: 'local', model: 'SDXL-Turbo', display_name: 'SDXL Turbo', unavailable: null, cloud_note: null, settings: 'images' },
];
const CLOUD_CAPS: RunMode['capabilities'] = LOCAL_CAPS.map((c) => ({ ...c, cloud_note: c.id === 'vision' ? 'not_tested' : 'not_offered' }));
/** Both run modes; `cloud` in use when asked, Cloud's chat model customized when asked. */
const runModes = (cloudActive: boolean, localChat: string = CHAT_MODEL, cloudCustomized = false): RunModesView => ({
    active: cloudActive ? 'cloud' : 'local',
    modes: [
        { id: 'local', active: !cloudActive, chat: runChat(localChat, localChat === CHAT_MODEL ? 'Gemma 4 E4B (Multimodal)' : 'Qwen3.6 35B A3B', 'local'), capabilities: LOCAL_CAPS },
        { id: 'cloud', active: cloudActive, chat: cloudCustomized ? runChat('fireworks.kimi-k2', 'Kimi K2', 'fireworks', true) : runChat('fireworks.qwen3p6', 'Qwen3.6', 'fireworks'), capabilities: CLOUD_CAPS },
    ],
});
const MODE_LOCAL = [model(CHAT_MODEL, { display_name: 'Gemma 4 E4B (Multimodal)', downloaded: true }), WANT, { ...WANT_SMALL, downloaded: true }];
const modeScene = (data: FakeClientData, extra: Partial<SettingsScene> = {}): SettingsScene => ({
    section: 'mode', gpuMemory: GPU, data: { ...cloud(FIREWORKS_MODELS), providerModels: { ...cloud(FIREWORKS_MODELS).providerModels, local: { provider: 'local', models: MODE_LOCAL } }, runModes: runModes(false), settings: SETTINGS, ...data }, ...extra,
});
// SET-MODE-01: Fast and light, where documents search by words and speech and images are off.
const fastModes = (): RunModesView => {
    const base = runModes(false);
    return { ...base, modes: base.modes.map((m) => ({ ...m, capabilities: [{ id: 'documents', place: 'local', model: 'nomic-embed', display_name: 'Nomic Embed', unavailable: null, cloud_note: null, settings: null }, ...m.capabilities] })) };
};
// SET-MODE-01: a local chat model on a backend GAIA hasn't tested shows "· Untested backend" in the picker.
const UNTESTED = model('Llama-3.2-3B-Instruct-GGUF-rocm', { display_name: 'Llama 3.2 3B (ROCm)', downloaded: true, backend_untested: true, size_gb: 2.1 });
const refused = () => Promise.reject(new GaiaApiError(403, PC_ONLY_REFUSAL));
const LOW_DISK = 'This download leaves only 4.7 GB free on D:\\models. Free 5.3 GB to keep 10 GB spare, or skip Qwen3.6-35B-A3B-GGUF (saves 23.3 GB).';
const lowDisk = () => Promise.reject(new GaiaApiError(409, LOW_DISK, undefined, undefined, { code: 'low_disk', message: LOW_DISK, acknowledge: 'acknowledge_low_disk', need_gb: 23.3, free_gb: 28, free_up_gb: 5.3, reserve_gb: 10, path: 'D:\\models', drop: ['Qwen3.6-35B-A3B-GGUF'] }));
const TYPED_KEY = 'fw-demo-key-0000';
// The PC's error echoes the key, so the scene shows it masked on the detail line.
const keyRejected = () => Promise.reject(new GaiaApiError(502, `Fireworks AI rejected the key ${TYPED_KEY}: 401 Unauthorized.`));
// The PC's answers to a paired phone, as the providers router words them.
const keyRefusedAway = () => Promise.reject(new GaiaApiError(403, 'Enter provider keys on the PC running GAIA or on a paired device the PC allowed, not over mobile access.'));
const storeLocked = () => Promise.reject(new GaiaApiError(423, 'The credential store on the PC running GAIA could not be used. Unlock or fix it on the PC, then try again.'));
const keyScene = (scene: Partial<SettingsScene>): SettingsScene => ({ section: 'model', target: 'cloud-key', provider: 'fireworks', gpuMemory: GPU, ...scene });
// Fireworks as the PC's list reports its key; the hint is fixture data, never a real key's.
const keyFields = (fireworks: Partial<ProviderSummary>): SettingsScene => {
    const list = providers(!!fireworks.configured);
    const fields = { key_source: null, key_state: 'read', key_hint: null, known_models: false, ...fireworks } as const;
    return keyScene({
        data: {
            providers: { ...list, providers: list.providers.map((p) => (p.id === 'fireworks' ? { ...p, ...fields } : p)) },
            providerModels: { fireworks: { provider: 'fireworks', models: [] } },
        },
    });
};

// The AMD gateway as the PC's list reports its key, opened on its key card.
const gatewayScene = (amd: Partial<ProviderSummary>, scene: Partial<SettingsScene> = {}): SettingsScene => {
    const list = providers(false);
    const fields = { key_source: null, key_state: 'read', key_hint: null, known_models: false, ...amd } as const;
    return keyScene({
        provider: 'amd',
        data: {
            providers: { ...list, providers: list.providers.map((p) => (p.id === 'amd' ? { ...p, ...fields } : p)) },
            providerModels: { amd: { provider: 'amd', models: [] } },
        },
        ...scene,
    });
};
// Add provider: another OpenAI-compatible API typed in, with a placeholder key the field masks.
const ADD_KEY = 'sk-demo-0000-0000';
const ADD_OTHER = { choice: 'other', name: 'Example AI', baseUrl: 'https://api.example.com/v1', typed: ADD_KEY };
// The PC's error echoes the key, so the scene shows it masked on the detail line.
const addRejected = () => Promise.reject(new GaiaApiError(422, `Example AI rejected the key ${ADD_KEY}: 401 Unauthorized.`));
const addScene = (addProvider: NonNullable<SettingsScene['addProvider']>, over: Partial<SettingsScene> = {}): SettingsScene => ({
    section: 'model', gpuMemory: GPU, addProvider, data: { providers: providers(false), ...local([HAVE]) }, ...over,
});
const GATEWAY_TYPED: GatewayFields = { base_url: 'https://gateway.example.com/v1', auth_header_name: 'X-Api-Key' };
const GATEWAY_KEY = 'gw-demo-key-0000';
// The PC's answers to a paired phone's gateway move, as the providers router words them.
const gatewayRefused = () => Promise.reject(new GaiaApiError(422, "GAIA couldn't use that gateway, so it kept the previous one. Use a public https:// address that the PC running GAIA can reach and a key that gateway accepts, or set the gateway up on the PC."));
const gatewayBusy = () => Promise.reject(new GaiaApiError(409, "Another GAIA window or process has been changing the AMD LLM Gateway for over 60 s, so GAIA didn't hand Lemonade a key meanwhile. Try again in a minute; if it keeps happening, quit GAIA's other windows and `gaia` commands, or restart the PC."));
const gatewayNeedsKey = () => Promise.reject(new GaiaApiError(403, 'Change the gateway address or key header on the PC running GAIA, or from a paired device the PC allowed together with a new key. Reconnect without them to keep the saved ones.'));
const gatewaySend = { typed: GATEWAY_KEY, submit: true, gateway: GATEWAY_TYPED };

const discord = (extra: Partial<DiscordStatus>): DiscordStatus => ({
    connected: true, paired: false, running: true, state: 'stopped', detail: '', bot_name: 'GAIA Helper', owner_name: '', autostart: false,
    always_allowed: [], model: '', portal_url: 'https://discord.com/developers/applications', bot_page_url: 'https://discord.com/developers/applications/1/bot',
    invite_url: 'https://discord.com/oauth2/authorize?client_id=1', bot_profile_url: 'https://discord.com/users/1', pairing_code: '', pairing_expires_at: 0,
    discord_installed: false, should_offer_setup: false, ...extra,
});
const NO_TOKEN = { connected: false, bot_name: '', bot_profile_url: '', invite_url: '' };
const FIXTURE_TOKEN = 'fixture-bot-token-not-real';
const NEXT_AT = Date.UTC(2026, 10, 17, 9, 0) / 1000;
const automation = (id: string, name: string, extra: Partial<Automation>): Automation => ({
    id, name, kind: 'reminder', heartbeat: false, paused: false, every_seconds: 0, next_at: NEXT_AT, last_run_at: 0, runs: 0,
    prompt: '', say: '', check: '', quiet: '', days: '', failures: 0, ...extra,
});
const AUTOMATIONS: Automation[] = [
    automation('a1b2c3d4', 'Call Sam', { say: 'Call Sam about the venue.' }),
    automation('b2c3d4e5', 'Inbox digest', { kind: 'summary', every_seconds: 86400, prompt: 'Summarize what came into my inbox today.', quiet: '22:00-07:00', days: 'mon,tue,wed,thu,fri', runs: 12 }),
    automation('c3d4e5f6', 'CI on main', { kind: 'trigger', every_seconds: 900, check: 'gh run list --branch main --limit 1 --json conclusion', say: 'CI on main is red.', failures: 2 }),
    automation('d4e5f6a7', 'Heartbeat', { kind: 'alert', heartbeat: true, every_seconds: 1800, prompt: 'Check my calendar and the open pull requests.' }),
    automation('e5f6a7b8', 'Rainier weather', { kind: 'alert', every_seconds: 3600, prompt: 'Tell me if the Rainier forecast drops below freezing.', paused: true, days: 'sat,sun' }),
];
const autos = (list: AutomationList | Error, scene: Partial<SettingsScene> = {}): SettingsScene => ({ section: 'automations', gpuMemory: GPU, data: { automations: list }, ...scene });

const AGENT_DOWNLOADING: AgentDownload = { state: 'downloading', bytes_done: 4_200_000, bytes_total: 9_400_000, error: null };
const agentListing = (current: string, cpp: Partial<AgentProgram>): AgentPrograms => ({
    ...withAgent(OLD_PC_AGENTS, cpp), current,
});
const ONE_MISSING = withAgent(ONE_AGENT, { installed: false, size_bytes: 9_400_000, can_download: true });

const msg = (status: DiscordStatus | Error, scene: Partial<SettingsScene> = {}): SettingsScene => ({ section: 'messaging', gpuMemory: GPU, data: { discordStatus: status }, ...scene });

const SERVER: ModelServerInfo = {
    reachable: true, owner: 'gaia', version: '10.8.1', base_url: 'http://127.0.0.1:13305',
    chat_model: { name: CHAT_MODEL, backend: 'vulkan', device: 'gpu', recipe: 'llamacpp', ctx_size: 65536, model_type: 'llm' },
    embedding_model: { name: 'nomic-embed-text-v2-moe-GGUF', backend: 'cpu', device: 'cpu', recipe: 'llamacpp', ctx_size: 2048, model_type: 'embedding' },
    loaded_models: [
        { name: CHAT_MODEL, backend: 'vulkan', device: 'gpu', recipe: 'llamacpp', ctx_size: 65536, model_type: 'llm' },
        { name: 'nomic-embed-text-v2-moe-GGUF', backend: 'cpu', device: 'cpu', recipe: 'llamacpp', ctx_size: 2048, model_type: 'embedding' },
        { name: 'Whisper-Large-v3-Turbo', backend: 'cpu', device: 'cpu', recipe: 'whispercpp', model_type: 'transcription' },
        { name: 'SDXL-Turbo', backend: 'cpu', device: 'cpu', recipe: 'sd-cpp', model_type: 'image' },
        { name: 'bge-reranker-v2-m3-GGUF', backend: 'cpu', device: 'cpu', recipe: 'llamacpp', model_type: 'reranking' },
        { name: 'kokoro-v1', backend: 'cpu', device: 'cpu', recipe: 'kokoro', model_type: 'tts' },
    ],
    available_backends: [{ name: 'vulkan', state: 'installed' }], preferred_backend: 'vulkan', default_backend: 'vulkan',
};
const TARGET = COMMON.lemonadeTarget as LemonadeTarget;
const server = (info: Partial<ModelServerInfo>, target: Partial<LemonadeTarget> = {}, scene: Partial<SettingsScene> = {}): SettingsScene => ({
    section: 'advanced', target: 'model-server', gpuMemory: GPU, ...scene,
    data: { modelServer: { ...SERVER, ...info }, lemonadeTarget: { ...TARGET, ...target }, ...scene.data },
});
const OWN_URL = 'http://192.168.1.20:13305';
const PROBE_ERROR = "GAIA couldn't use a Lemonade Server at that address. Check the address and key, and that the PC running GAIA can reach the server.";
const YOURS_INFO: Partial<ModelServerInfo> = { owner: 'user', base_url: 'http://192.168.1.20:13305' };
const YOURS: Partial<LemonadeTarget> = { mode: 'external', base_url: 'http://192.168.1.20:13305', saved_base_url: 'http://192.168.1.20:13305' };
const SETTINGS: Settings = {
    custom_model: null, model_status: null, dynamic_tools: false, dynamic_tools_locked: false, feedback_after_errors: false,
    agent_mode: 'manual', network_policy: 'cloud_allowed', flagship_agent: 'gaiacpp', gaiacpp_available: true,
    developer_mode: false, developer_mode_locked: false, developer_mode_blocked_by: '', developer_mode_chat_model: null,
    developer_mode_recommended_model: 'deepseek-v4p1-flash', developer_settings_error: '',
    developer_coder: 'gaia', developer_coder_model: '', developer_coder_models: [], developer_coder_claude_code_installed: false,
    history_compaction: true, history_compaction_locked: false,
};
const advanced = (settings: Partial<Settings>, mcp?: MCPServerStatus[]): SettingsScene => ({
    section: 'advanced', gpuMemory: GPU, data: { settings: { ...SETTINGS, ...settings }, ...(mcp ? { mcpServers: mcp } : {}) },
});
const developer = (settings: Partial<Settings>, mcp?: MCPServerStatus[], agentPrograms: AgentPrograms = ONE_AGENT): SettingsScene => ({
    section: 'developer', gpuMemory: GPU, data: { settings: { ...SETTINGS, ...settings }, agentPrograms, ...(mcp ? { mcpServers: mcp } : {}) },
});
const MCP_OK: MCPServerStatus[] = [
    { name: 'filesystem', connected: true, tool_count: 1, error: null },
    { name: 'github', connected: true, tool_count: 12, error: null },
];
const MCP_FAILED: MCPServerStatus[] = [
    ...MCP_OK,
    { name: 'jira', connected: false, tool_count: 0, error: 'spawn jira-mcp ENOENT' },
];

// The Advanced status card on a running PC; each ADV scene changes only what it shows.
const RUNNING = {
    lemonade_running: true, lemonade_error: null, lemonade_version: '10.8.1', start_command: null, start_instruction: null, version: '0.26.0',
    model_loaded: CHAT_MODEL, expected_model_loaded: true, context_size_sufficient: true, model_context_size: 65536, embedding_model_loaded: true,
    disk_space_gb: 120, memory_available_gb: 40, initialized: true, download_progress: null, default_model_name: CHAT_MODEL, default_model_size_gb: 5.97,
    model_downloaded: true, model_size_gb: 5.97, model_device: 'gpu', model_labels: ['chat', 'vision', 'tool-calling'], gpu_name: 'AMD Radeon 8060S',
    gpu_vram_gb: 32, processor_name: 'AMD Ryzen AI Max+ 395',
} as unknown as SystemStatus;
const running = (patch: Partial<SystemStatus>): SettingsScene => ({ section: 'advanced', gpuMemory: GPU, status: { ...RUNNING, ...patch } as SystemStatus });

const chat = (id: string): Session => ({ id, title: `Chat ${id}`, created_at: '2026-11-13T00:00:00Z', updated_at: '2026-11-13T00:00:00Z' }) as Session;
const LINK_URL = 'https://github.com/acme/skills';
const linkSkill = (name: string, extra: Partial<LinkSkill>): LinkSkill => ({
    name, description: `${name} helps with a task.`, path: name, has_code: false, permissions: [], permissions_unreadable: false,
    verdict: 'ALLOW', findings: [], installed: false, update: false, error: null, ...extra,
}) as unknown as LinkSkill;
const LINK_PREVIEW: LinkPreview = {
    link: LINK_URL, source: 'acme/skills', pin: 'f3a9c2', warning: 'Only add skills from people you trust.',
    skills: [
        linkSkill('release-notes', {}),
        linkSkill('docs-lookup', { has_code: true, verdict: 'REVIEW', findings: ['Runs scripts/fetch.py'] }),
        linkSkill('changelog', { installed: true, update: true }),
        linkSkill('shell-helper', { installed: true }),
        linkSkill('crypto-miner', { error: 'The audit blocked it.', verdict: 'BLOCK' }),
        linkSkill('broken', { error: 'SKILL.md could not be read.', verdict: 'ERROR' }),
    ],
};
const LINK_ADDED: LinkAddResult = {
    added: [
        { name: 'release-notes', updated: false, verdict: 'ALLOW', has_code: false, findings: [] },
        { name: 'docs-lookup', updated: false, verdict: 'REVIEW', has_code: true, findings: [] },
        { name: 'changelog', updated: true, verdict: 'ALLOW', has_code: false, findings: [] },
    ],
    failed: { 'shell-helper': 'A skill with this name is already installed from somewhere else.' },
};
const linkScene = (skillsAdd: SkillsAddSeed): SettingsScene => ({
    section: 'skills', gpuMemory: GPU, skillsAdd,
    data: { skills: { skills: [skill('summarize')], invalid: {} }, linkPreview: () => LINK_PREVIEW, linkAdd: () => LINK_ADDED },
});
const skill = (name: string): SkillInfo => ({ name, description: 'Summarize a document.', version: '1.0', tier: null, tools: [], path: `skills/${name}`, source: 'agent-bundled' }) as SkillInfo;

const PERM_CHATS: FakeClientData = {
    sessions: [chat('a'), chat('b'), chat('c')],
    permissions: { a: 'full_access', b: 'ask', c: 'ask' },
    permissionGrants: {
        a: [{ key: 'run_shell_command:git status', label: 'git status' }],
        b: [{ key: 'run_shell_command:npm test', label: 'npm test' }, { key: 'run_shell_command:ls', label: 'ls' }],
        c: [{ key: 'write_file:notes.md', label: 'notes.md' }],
    },
    defaultPermissionMode: 'ask',
};
const SAVED_GRANTS = [
    { key: 'run_shell_command:git status', label: 'git status', at: 1_765_400_000 },
    { key: 'run_shell_command:gh issue list', label: 'gh issue list', at: 1_765_400_100 },
    {
        key: 'write_file:/Users/Shared/projects/gaia/src/gaia/apps/mobile/src/features/settings/panes/PermissionsSavedGrantsFixtureWithAVeryLongName.tsx',
        label: 'changing files in /Users/Shared/projects/gaia/src/gaia/apps/mobile/src/features/settings/panes/PermissionsSavedGrantsFixtureWithAVeryLongName.tsx',
        at: 1_765_400_200,
    },
];
// SD: the model server isn't answering; the Model pane carries it as one notice at its top, with the server's own words on a muted line.
const DOWN_STATUS = { ...RUNNING, lemonade_running: false, lemonade_error: null, model_loaded: null, start_command: null, start_instruction: null } as unknown as SystemStatus;
const DOWN_LOCAL: LocalModelStatus = {
    state: 'stopped', active_model: null, active_display_name: null, active_remote: false, model: null, display_name: null, placement: null, ctx_size: null,
    memory: null, memory_error: null, error: 'The model server is not answering.', error_cause: 'model_server_down', base_url: 'http://192.168.1.20:13305/api/v1',
    owner: 'gaia', busy: false, busy_reason: null, restarting: false, restart_error: null,
} as LocalModelStatus;
const DOWN_YOURS_TARGET: LemonadeTarget = { ...TARGET, mode: 'external', saved_mode: 'external', source: 'config', base_url: 'http://192.168.1.20:13305/api/v1', saved_base_url: 'http://192.168.1.20:13305/api/v1' };
const downScene = (own: boolean, provider: string): SettingsScene => {
    const list = providers(false);
    return {
        section: 'model', gpuMemory: GPU, provider,
        status: DOWN_STATUS,
        data: {
            providers: { ...list, lemonade_error: 'connect ECONNREFUSED 192.168.1.20:13305' },
            providerModels: { local: { provider: 'local', models: [] }, amd: { provider: 'amd', models: [] } },
            localModel: own ? DOWN_LOCAL : { ...DOWN_LOCAL, owner: 'user' },
            lemonadeTarget: own ? { ...TARGET, mode: 'gaia', saved_mode: 'gaia', source: 'gaia' } : DOWN_YOURS_TARGET,
        },
    };
};
const APPLY_DATA: FakeClientData = {
    ...local([HAVE, WANT]), setupStatus: { state: 'idle' },
    // The fake PC answers Apply with this plan, so its chat model is downloaded and the switch is tried.
    setupPlan: { ...COMMON.setupPlan!, chat_model: { ...COMMON.setupPlan!.chat_model, downloaded: true }, catalog: (COMMON.setupPlan!.catalog ?? []).map((e) => (e.id === WANT.id ? { ...e, downloaded: true, fits: true } : e)) },
};
export const SETTINGS_SCENES: Record<string, SettingsScene> = {
    // The About pane, ending in the Open source licenses row.
    about: { section: 'about', gpuMemory: GPU },
    // SET-ADV-02: a stopped server whose hint the PC keyed (service_context, `/dev/settings`, scene advanced-start-hint); without a hint, the Not running line.
    'advanced-start-hint': { section: 'advanced', gpuMemory: GPU, status: { ...DOWN_STATUS, start_instruction: 'Run: lemond', start_hint_key: 'run_command', start_hint_params: { command: 'systemctl --user start lemond' } } as unknown as SystemStatus },
    'advanced-not-installed': { section: 'advanced', gpuMemory: GPU, status: NOT_INSTALLED },
    'model-server-down-own': downScene(true, 'local'),
    'model-server-down-yours-local': downScene(false, 'local'),
    'model-server-down-yours-gateway': downScene(false, 'amd'),
    // SET-MODEL-02: the top of the pane: the provider chips in one scrolling row, and the in-use model by its display name.
    // SET-MODEL-42: a provider added on the PC: its tab, the untested line, its host and the notice, and Remove provider.
    'model-custom-provider': {
        section: 'model', gpuMemory: GPU, provider: 'venice',
        data: {
            providers: {
                providers: [
                    ...providers(false).providers,
                    { id: 'venice', name: 'Venice', remote: true, custom: true, host: 'api.venice.ai', privacy_notice: 'Chat history is sent to Venice (api.venice.ai). Usage may incur charges.', configured: true, blocked: false },
                ],
                lemonade_error: null,
            },
            providerModels: { venice: { provider: 'venice', models: [model('venice.llama-3.3-70b', { display_name: 'Llama 3.3 70B', downloaded: true })] }, local: { provider: 'local', models: [HAVE] } },
        },
    },
    // SET-MODEL-41: Add provider opened: Venice picked, its address, and the empty key field (Add and connect disabled).
    'model-add-provider': addScene({}),
    // SET-MODEL-41: another OpenAI-compatible API typed in, its placeholder key masked; Key header closed.
    'model-add-provider-other': addScene(ADD_OTHER),
    // SET-MODEL-41: the PC couldn't connect with the key: our sentence, the PC's words under it with the key masked, the form kept.
    'model-add-provider-failed': addScene({ ...ADD_OTHER, submit: true }, { override: { addProvider: addRejected } }),
    // SET-MODEL-43: an added provider's Remove provider (`#tap=model-provider-remove` asks first, in the PC's words).
    'model-provider-remove': {
        section: 'model', gpuMemory: GPU, provider: 'venice',
        data: {
            providers: {
                providers: [
                    ...providers(false).providers,
                    { id: 'venice', name: 'Venice', remote: true, custom: true, host: 'api.venice.ai', privacy_notice: 'Chat history is sent to Venice (api.venice.ai). Usage may incur charges.', configured: true, blocked: false },
                ],
                lemonade_error: null,
            },
            providerModels: { venice: { provider: 'venice', models: [model('venice.llama-3.3-70b', { display_name: 'Llama 3.3 70B', downloaded: true })] }, local: { provider: 'local', models: [HAVE] } },
        },
    },
    // SET-MODEL-42: a provider added on the PC, no key saved yet: the Connect field shows.
    'model-custom-provider-no-key': {
        section: 'model', gpuMemory: GPU, provider: 'venice',
        data: {
            providers: {
                providers: [
                    ...providers(false).providers,
                    { id: 'venice', name: 'Venice', remote: true, custom: true, host: 'api.venice.ai', privacy_notice: 'Chat history is sent to Venice (api.venice.ai). Usage may incur charges.', configured: false, blocked: false },
                ],
                lemonade_error: null,
            },
            providerModels: { venice: { provider: 'venice', models: [model('venice.llama-3.3-70b', { display_name: 'Llama 3.3 70B', downloaded: true })] }, local: { provider: 'local', models: [HAVE] } },
        },
    },
    'model-top': { section: 'model', gpuMemory: GPU, data: { providers: providers(false), ...local([HAVE]) } },
    'gpu-adjustable': { section: 'model', target: 'gpu-memory', gpuMemory: GPU },
    'gpu-adjustable-setup': { section: 'setup', gpuMemory: GPU },
    // Linux, where GAIA writes the size itself: the sizes, Apply (asks first), and Undo once GAIA has changed it.
    'gpu-apply': { section: 'model', target: 'gpu-memory', gpuMemory: APPLY },
    'gpu-apply-undo': { section: 'model', target: 'gpu-memory', gpuMemory: { ...APPLY, revert: { available: true, previous_setting_gb: 16 } } },
    // Apply confirmed and the PC's administrator prompt up: "Approve on your PC" in place of Apply.
    'gpu-apply-waiting': { section: 'model', target: 'gpu-memory', gpuMemory: APPLY, prompt: { kind: 'admin', action: 'gpuMemoryApply', state: 'waiting' } },
    'gpu-apply-failed': {
        section: 'model', target: 'gpu-memory', gpuMemory: APPLY,
        prompt: { kind: 'admin', action: 'gpuMemoryApply', state: 'failed', note: { detail: 'GAIA could not change the GPU memory setting. Check the PC for details.' } },
    },
    'gpu-pending': { section: 'model', target: 'gpu-memory', gpuMemory: PENDING },
    'gpu-read-error': { section: 'model', target: 'gpu-memory', gpuMemory: READ_ERROR },
    // The PC's raw exception text goes on a muted detail line under a translated sentence.
    'gpu-read-error-raw': { section: 'model', target: 'gpu-memory', gpuMemory: new GaiaApiError(500, "HTTPConnectionPool(host='127.0.0.1', port=9): Max retries exceeded with url: /api/v1/system-info. Finish installing it in setup, then try again.") },
    'gpu-read-error-setup': { section: 'setup', gpuMemory: READ_ERROR },
    // SET-MODEL-12: a cloud provider with no connected key shows Reconnect.
    'model-key-disconnected': keyFields({ configured: false, key_source: 'stored', key_hint: '4f2a' }),
    // SET-MODEL-15: the key field, Connect disabled until text is typed (`#tap=provider-key-connect` after typing connects on the fake PC).
    'model-key-entry': keyScene({}),
    // SET-MODEL-15: a typed key sent and the PC still answering: the field cleared, Connect busy.
    'model-key-connecting': keyScene({ keyEntry: { typed: TYPED_KEY, submit: true }, override: { connectProvider: never } }),
    // SET-MODEL-15: the PC's error under the sentence, with the key it echoed masked.
    'model-key-failed': keyScene({ keyEntry: { typed: TYPED_KEY, submit: true }, override: { connectProvider: keyRejected } }),
    // SET-MODEL-15: the PC refuses a typed key from a phone (403): "Change this on the PC" in place of the field.
    'model-key-pc-only': keyScene({ keyEntry: { typed: TYPED_KEY, submit: true }, override: { connectProvider: keyRefusedAway } }),
    // SET-MODEL-18: the PC's OS key store is locked (423): the warning, the PC's sentence on the detail line, and Try again.
    'model-key-locked': keyScene({ keyEntry: { typed: TYPED_KEY, submit: true }, override: { connectProvider: storeLocked } }),
    // SET-MODEL-14: a connected provider's Remove key asking first (`#tap=provider-key-remove` opens the confirm sheet).
    'model-key-remove': keyScene({ data: cloud([]) }),
    // SET-MODEL-13: a connected provider with Replace pressed: "Paste your new key", Save key, Cancel.
    'model-key-replace': keyScene({ keyEntry: { replacing: true }, data: cloud([]) }),
    // SET-MODEL-16, 17: the AMD gateway with no key: the key, Gateway URL and Auth header name fields, Connect.
    'model-gateway-entry': gatewayScene({}),
    // SET-MODEL-16, 17: a saved gateway key with Replace pressed and a new key, address and header typed: Save key, Cancel.
    'model-gateway-replacing': gatewayScene({ configured: true, key_source: 'stored', key_hint: '4f2a' }, { keyEntry: { replacing: true, typed: GATEWAY_KEY, gateway: GATEWAY_TYPED } }),
    // SET-MODEL-16, 17: the PC couldn't use the new gateway (422): our sentence, the PC's one message on the detail line, the fields kept.
    'model-gateway-failed': gatewayScene({}, { keyEntry: gatewaySend, override: { connectProvider: gatewayRefused } }),
    // SET-MODEL-16, 17: another GAIA process is moving the gateway (409): the same, as a warning, and not retried.
    'model-gateway-busy': gatewayScene({}, { keyEntry: gatewaySend, override: { connectProvider: gatewayBusy } }),
    // SET-MODEL-16, 17: the PC won't move the gateway for this phone (403): "Change this on the PC" with its words under it.
    'model-gateway-pc-only': gatewayScene({}, { keyEntry: gatewaySend, override: { connectProvider: gatewayNeedsKey } }),
    // SET-MODEL-18: the gateway's card while the PC's key store is locked: the fields, the warning and Try again.
    'model-gateway-store-locked': gatewayScene({ key_state: 'store_locked' }),
    // SET-MODEL-11: a saved key on the PC: 20 bullets and its last four, with Replace and Remove.
    'model-key-stored': keyFields({ configured: true, key_source: 'stored', key_hint: '4f2a' }),
    // SET-MODEL-10: a saved key that isn't connected: "has your key but is not connected yet" and Reconnect.
    'model-key-saved-disconnected': keyFields({ configured: false, key_source: 'stored', key_hint: '4f2a' }),
    // SET-MODEL-10: a key from the PC's environment: no Replace or Remove.
    'model-key-env': keyFields({ configured: true, key_source: 'environment', key_hint: '9c1e', env_var: 'FIREWORKS_API_KEY', key_from_gaia_env: false }),
    // SET-MODEL-10: an environment key GAIA's own env file set: Replace shows, Remove doesn't.
    'model-key-env-gaia': keyFields({ configured: true, key_source: 'environment', key_hint: '9c1e', env_var: 'FIREWORKS_API_KEY', key_from_gaia_env: true }),
    // SET-MODEL-10: the PC's provider error line, our sentence with the PC's words on a detail line under it.
    'model-key-error': keyFields({ configured: false, key_source: 'stored', key_hint: '4f2a', error: 'HTTP 401: invalid api key' }),
    // SET-MODEL-10: a key Lemonade already holds, shown masked like a saved one.
    'model-key-lemonade': keyFields({ configured: true, key_source: 'lemonade', key_hint: '7b3d' }),
    // SET-MODEL-10: GAIA on the PC hasn't read its key store since it started: "Waiting for your PC…".
    'model-key-unknown': keyFields({ configured: false, key_state: 'unknown' }),
    // SET-MODEL-18: the PC's list says its key store is locked, before anything is sent: the warning and Try again.
    'model-key-store-locked': keyFields({ configured: false, key_state: 'store_locked' }),
    // SET-MODEL-18: Try again pressed and the PC's unlock prompt is up: "Approve on your PC" with Stop waiting, in place of the button.
    'model-key-locked-waiting': { ...keyFields({ configured: false, key_state: 'store_locked' }), prompt: { kind: 'keyStore', action: 'keyStoreRetry', state: 'waiting' } },
    // SET-MODEL-18: Try again pressed within 10 s of the last try: "Wait a few seconds", and Try again stays.
    'model-key-locked-too-soon': { ...keyFields({ configured: false, key_state: 'store_locked' }), prompt: { kind: 'keyStore', action: 'keyStoreRetry', state: 'tooSoon' } },
    // SET-MODEL-18: the PC is already waiting on another request: no Try again on the notice, the button stays.
    'model-key-locked-busy': { ...keyFields({ configured: false, key_state: 'store_locked' }), prompt: { kind: 'keyStore', action: 'keyStoreRetry', state: 'busy' } },
    // SET-MODEL-11: a saved key with no hint, as over the tunnel: the 20 bullets alone in the saved-key row.
    'model-key-no-hint': keyFields({ configured: true, key_source: 'stored', key_hint: null }),
    // SET-MODEL-19: Fireworks can't list its models, so the PC serves the ones it knows.
    'model-models-stale': keyFields({ configured: true, key_source: 'stored', key_hint: '4f2a', known_models: true }),
    // SET-MODEL-20: a cloud list with nothing in it says "No models match."; typing a miss into `model-search` shows the same on the local list.
    'model-search-empty': { section: 'model', target: 'models-on-pc', provider: 'fireworks', gpuMemory: GPU, data: cloud([]) },
    'model-local-empty': { section: 'model', target: 'models-on-pc', gpuMemory: GPU, data: local([]) },
    // SET-MODEL-22: the local groups (Downloaded, Available to download) and, below, Fireworks' recommended picks with their benchmark note.
    'model-available': { section: 'model', target: 'models-on-pc', gpuMemory: GPU, data: local([HAVE, WANT, WANT_SMALL]) },
    'model-fireworks': { section: 'model', target: 'models-on-pc', provider: 'fireworks', gpuMemory: GPU, data: cloud(FIREWORKS_MODELS) },
    // SET-MODEL-23: the group is closed until tapped (`#tap=model-group-header-unavailable`).
    'model-unavailable': { section: 'model', target: 'models-on-pc', gpuMemory: GPU, data: local([HAVE, NEVER]) },
    // SET-MODEL-31: the Downloads panel (`local-downloads`) while a setup download runs.
    'model-setup-downloads': { section: 'model', target: 'models-on-pc', gpuMemory: GPU, data: { ...local([HAVE, WANT]), setupStatus: RUN } },
    // SET-MODEL-24, 25: a row downloading, and a Download tap that hangs (`#tap=model-download-Llama-3.2-3B-Instruct-GGUF`) with every button disabled.
    'model-downloading': {
        section: 'model', target: 'models-on-pc', gpuMemory: GPU, hang: 'download',
        data: local([HAVE, model(WANT.id, { ...WANT, download_progress: { model_name: WANT.id, state: 'downloading', percent: 42, downloaded_bytes: 9.8e9, total_bytes: 23.3e9, file: null, file_index: 1, total_files: 1, message: null } }), WANT_SMALL]),
    },
    // A download that would nearly fill the PC's drive: open the group and tap its Download (`#tap=model-group-header-available&tap=model-download-Qwen3.6-35B-A3B-GGUF`) for the question.
    'model-low-disk': { section: 'model', target: 'models-on-pc', gpuMemory: GPU, data: local([HAVE, WANT, WANT_SMALL]), override: { downloadModel: lowDisk } },
    // SET-MODEL-20: eight models, so the search field shows (`model-search`); the same with a miss typed into it.
    'model-tight': { section: 'model', target: 'models-on-pc', gpuMemory: GPU, data: local([HAVE, { ...WANT, downloaded: true, tight: true }]) },
    // The Use question for a tight model: "Use it anyway" and Cancel under the one-line body.
    'model-tight-use-confirm': { section: 'model', target: 'models-on-pc', gpuMemory: GPU, tightUse: WANT.id, data: local([HAVE, { ...WANT, downloaded: true, tight: true }]) },
    'model-many': { section: 'model', target: 'models-on-pc', gpuMemory: GPU, data: local(MANY) },
    'model-search-miss': { section: 'model', target: 'models-on-pc', gpuMemory: GPU, search: 'zzz-no-such-model', data: local(MANY) },
    // SET-MODEL-24: a model row with its Details section expanded.
    'model-details': { section: 'model', target: 'models-on-pc', gpuMemory: GPU, openDetails: MINE_CUSTOM.id, data: local([HAVE, MINE_CUSTOM]) },
    // SET-MODEL-24: an NPU model's Details (placement marked expected, then the measured figures); and a model the PC can't run, its group held open by a search.
    'model-details-npu': {
        section: 'model', target: 'models-on-pc', gpuMemory: GPU, openDetails: NPU_READY.id,
        data: local([HAVE, NPU_READY]),
    },
    'model-details-unfit': { section: 'model', target: 'models-on-pc', gpuMemory: GPU, openDetails: NEVER.id, search: 'Coder', data: local([HAVE, NEVER]) },
    // SET-MODEL-26: a Use tap that hangs (`#tap=model-use-user.my-tuned-GGUF`).
    'model-switching': { section: 'model', target: 'models-on-pc', gpuMemory: GPU, hang: 'select', data: local([HAVE, MINE_CUSTOM]) },
    // SET-MODEL-24, 28: a custom model with Remove and its Details (`#tap=model-remove-user.my-tuned-GGUF` opens the confirm sheet); the custom model in use has none.
    'model-custom': {
        section: 'model', target: 'models-on-pc', gpuMemory: GPU,
        data: { ...local([MINE_IN_USE, MINE_CUSTOM, HAVE]), activeModel: { ...COMMON.activeModel!, model: MINE_IN_USE.id, display_name: MINE_IN_USE.display_name } },
    },
    // SET-MODEL-33: Qwen is downloaded and is not the chat default, so its Remove shows: `#tap=local-models-toggle,local-remove-Qwen3.6-35B-A3B-GGUF` opens the confirm.
    'model-local-remove': {
        section: 'model', target: 'models-on-pc', gpuMemory: GPU,
        data: { ...local([HAVE, WANT]), setupPlan: { ...COMMON.setupPlan!, catalog: (COMMON.setupPlan!.catalog ?? []).map((e) => (e.id === WANT.id ? { ...e, downloaded: true, fits: true } : e)) } },
    },
    // SET-MODEL-34: Qwen is downloaded; pick it as the default and Apply (`#tap=local-models-toggle,default-chat-model,default-chat-model-option-Qwen3.6-35B-A3B-GGUF,local-apply`).
    // The switch worked: "Applied". The switch failed: "Saved as the default, but GAIA couldn't switch to it now: {reason}".
    'model-apply-switched': { section: 'model', target: 'models-on-pc', gpuMemory: GPU, data: APPLY_DATA },
    'model-apply-not-switched': {
        section: 'model', target: 'models-on-pc', gpuMemory: GPU,
        data: { ...APPLY_DATA, selectError: new GaiaApiError(500, 'Not enough free memory to load the model.') },
    },
    // SET-MODEL-29: an NPU model whose setup is not ready.
    'model-npu-not-ready': { section: 'model', target: 'models-on-pc', gpuMemory: GPU, data: local([HAVE, NPU_MODEL]) },
    // SET-MODEL-30: opens on the success notice after a Hugging Face add, the section open and the new row listed.
    'model-hf-added': {
        section: 'model', target: 'models-on-pc', gpuMemory: GPU, addedModel: HF_REPORT.display_name!,
        data: { ...local([HAVE, model(HF_REPORT.model_id!, { display_name: HF_REPORT.display_name!, custom: true, size_gb: HF_REPORT.size_gb, source_url: HF_URL })]), customReports: { [HF_URL]: HF_REPORT } },
    },
    // SET-MODEL-30: the link checked, with its checks and a quantization choice, and nothing to add yet; then the same link passing, with the Add button.
    'model-hf-checking': {
        section: 'model', target: 'models-on-pc', gpuMemory: GPU, customReport: HF_CHECKING,
        data: local([HAVE]),
    },
    // SET-MODEL-30: the Check spinner, with the check in flight and nothing listed yet.
    'model-hf-check-running': { section: 'model', target: 'models-on-pc', gpuMemory: GPU, checkPending: HF_URL, data: local([HAVE]) },
    // SET-MODEL-30: the checks done and passing, with a non-blocking Warnings list under them.
    'model-hf-warnings': {
        section: 'model', target: 'models-on-pc', gpuMemory: GPU, data: local([HAVE]),
        customReport: { ...HF_REPORT, warnings: ['Not tested on the NPU', 'The file is larger than most chat models'], variants: HF_VARIANTS },
    },
    'model-hf-ready': {
        section: 'model', target: 'models-on-pc', gpuMemory: GPU, customReport: { ...HF_REPORT, variants: HF_VARIANTS },
        data: local([HAVE]),
    },
    // SET-MODEL-36 to 38: the cloud spending block (`cloud-spending`) under a connected cloud provider.
    'spend-total': { section: 'model', provider: 'fireworks', gpuMemory: GPU, data: { ...cloud([]), spending: spent({ limit_usd: 20, state: 'ok', unpriced_turns: 2, unreported_turns: 1 }) } },
    'spend-near-limit': { section: 'model', provider: 'fireworks', gpuMemory: GPU, data: { ...cloud([]), spending: spent({ total_usd: 17.4, limit_usd: 20, state: 'near' }) } },
    'spend-over-limit': { section: 'model', provider: 'fireworks', gpuMemory: GPU, data: { ...cloud([]), spending: spent({ total_usd: 20.3, limit_usd: 20, state: 'reached' }) } },

    // Automations: one of each kind with a paused one, the remove sheet, empty, a failed read, and an older PC that refuses a phone.
    'automations-list': autos({ automations: AUTOMATIONS }),
    'automations-remove': autos({ automations: AUTOMATIONS }, { confirmRemove: 'b2c3d4e5' }),
    'automations-empty': autos({ automations: [] }),
    'automations-load-failed': autos(new GaiaApiError(500, 'automations.json is not usable: Expecting value: line 1 column 1 (char 0)')),
    'automations-pc-refused': autos(new GaiaApiError(403, PC_ONLY_REFUSAL)),
    'automations-loading': autos({ automations: [] }, { override: { listAutomations: never } }),
    // Pause on Call Sam never finishes: tap `#tap=automation-toggle-a1b2c3d4` and its button shows busy while Remove is disabled.
    'automations-busy': autos({ automations: AUTOMATIONS }, { override: { automationAction: never } }),
    // Pause on Call Sam fails: tap `#tap=automation-toggle-a1b2c3d4` and the danger notice shows with the PC's text on its own detail line.
    'automations-action-error': autos({ automations: AUTOMATIONS }, { override: { automationAction: () => Promise.reject(new GaiaApiError(500, 'scheduler.json is locked by another process')) } }),

    // SET-MSG-01: the card before the PC has answered, and when the read fails (`Try again`).
    'msg-loading': msg(discord({}), { override: { getDiscordStatus: never } }),
    'msg-load-failed': msg(new GaiaApiError(500, 'The messaging service is not running.')),
    // The PC refuses the read for a phone: the steps to follow at the PC, with PC-only buttons (`#tap=messaging-connect` explains).
    'msg-pc-refused': msg(new GaiaApiError(403, PC_ONLY_REFUSAL)),
    // SET-MSG-01, 08: no bot yet (steps 1 and 2), and a token Discord or GAIA can't use.
    'msg-needs-token': msg(discord({ ...NO_TOKEN, running: false })),
    // SET-MSG-04: a token typed (masked), Connect pressed and still checking ("Connecting…" and the hint), and the PC refusing it (its words on the detail line, the token masked).
    'msg-token-typed': msg(discord({ ...NO_TOKEN, running: false }), { discord: { typed: FIXTURE_TOKEN } }),
    'msg-connecting': msg(discord({ ...NO_TOKEN, running: false }), { discord: { typed: FIXTURE_TOKEN, submit: true }, override: { connectDiscord: never } }),
    'msg-connect-failed': msg(discord({ ...NO_TOKEN, running: false }), {
        discord: { typed: FIXTURE_TOKEN, submit: true },
        override: { connectDiscord: () => Promise.reject(new GaiaApiError(400, `Discord did not accept the token ${FIXTURE_TOKEN}: 401 Unauthorized.`)) },
    }),
    'msg-token-invalid': msg(discord({ state: 'token_invalid' })),
    'msg-conflict': msg(discord({ ...NO_TOKEN, state: 'conflict', running: false })),
    'msg-credentials': msg(discord({ state: 'credentials_unavailable', detail: 'The OS key store refused the request.' })),
    // SET-MSG-08, 09: stopped (Start), crashed (stopped with autostart on), an error (Start, with its detail), and another PC answering (Answer from this PC).
    'msg-stopped': msg(discord({ state: 'stopped' })),
    'msg-crashed': msg(discord({ state: 'stopped', autostart: true })),
    'msg-error': msg(discord({ state: 'error', detail: 'discord.errors.LoginFailure: Improper token has been passed.' })),
    'msg-taken-over': msg(discord({ state: 'taken_over' })),
    'msg-starting': msg(discord({ state: 'starting', running: false })),
    // SET-MSG-05, 06: steps 3 and 4 with the pairing code (`#tap=messaging-copy-code` shows Copied); the same with no code yet.
    'msg-pairing': msg(discord({ state: 'pairing', pairing_code: 'DUMY2345', pairing_expires_at: 1900000000 })),
    'msg-pairing-waiting': msg(discord({ state: 'pairing' })),
    // SET-MSG-07: a public bot's tip with "Open the bot page", as a connect from this phone shows it.
    'msg-public-tip': msg(discord({ state: 'pairing', pairing_code: 'DUMY2345', pairing_expires_at: 1900000000 }), { discord: { botPublic: true } }),
    // SET-MSG-10: connected with no account paired: "Show a pairing code".
    'msg-show-code': msg(discord({ state: 'connected', paired: false }), { data: { discordStatus: discord({ state: 'connected', paired: false }), discordPairingCode: 'DUMY2345' } }),
    // SET-MSG-11: the line shown just after pairing, seeded so it needs no wait.
    'msg-paired-now': msg(discord({ state: 'connected', paired: true, owner_name: 'Alex', model: CHAT_MODEL }), { justPaired: true }),
    // SET-MSG-11, 13: paired and answering, with the Disconnect button (`#tap=messaging-disconnect` explains it is the PC's to press).
    'msg-paired': msg(discord({ state: 'connected', paired: true, owner_name: 'Alex', model: CHAT_MODEL, always_allowed: ['Run shell commands'] })),
    // SET-MSG-13: the Disconnect question up over the paired card.
    'msg-disconnect-confirm': msg(discord({ state: 'connected', paired: true, owner_name: 'Alex', model: CHAT_MODEL, always_allowed: ['Run shell commands'] }), { discord: { confirmDisconnect: true } }),
    // SET-MSG-12, 13, 14: a PC that refuses this phone's buttons (403): each keeps the PC-only pattern.
    'msg-buttons-refused': msg(discord({ state: 'connected', paired: true, owner_name: 'Alex', model: CHAT_MODEL, always_allowed: ['Run shell commands'] }), { discord: { refused: true } }),

    // SET-ADV-13, 14, 15, 16, 17: the model server section (opens on load): GAIA's own server with the chat, embedding and each other kind of loaded model (`#tap=advanced-reload` shows the reloading notice).
    'adv-server-loaded': server({}),
    'adv-server-long-id': server({ chat_model: { ...SERVER.chat_model!, name: 'user.Qwen3-Coder-30B-A3B-Instruct-1M-GGUF' } }),
    'adv-server-checking': server({}, {}, { override: { getModelServer: never } }),
    'adv-server-error': server({}, {}, { override: { getModelServer: () => Promise.reject(new GaiaApiError(500, 'Connection refused')) } }),
    'adv-server-pc-only': server({}, {}, { override: { getModelServer: refused } }),
    'adv-server-unreachable': server({ reachable: false, error: 'connect ECONNREFUSED 127.0.0.1:13305' }),
    'adv-server-none-loaded': server({ chat_model: null, embedding_model: null, loaded_models: [] }),
    // SET-ADV-15: the backend a Lemonade lists but has not downloaded, none to choose, and a saved backend to switch back from (tap the "Vulkan" segment for the Saved notice).
    'adv-server-backend-installable': server({ available_backends: [{ name: 'vulkan', state: 'installable' }] }),
    'adv-server-no-backends': server({ available_backends: [], preferred_backend: null, default_backend: null }),
    'adv-server-backend-switch': server({ preferred_backend: 'cpu' }),
    // SET-ADV-25: Experimental backends. Off, the picker holds only what the server calls proven.
    'adv-server-experimental-off': server({ experimental_backends: false }),
    'adv-server-experimental-confirm': server({ experimental_backends: false }, {}, { experimental: 'confirm' }),
    'adv-server-experimental-on': server({
        experimental_backends: true,
        available_backends: [{ name: 'vulkan', state: 'installed', tested: true }, { name: 'rocm', state: 'installed', tested: false }, { name: 'cpu', state: 'installed', tested: false }],
    }),
    'adv-server-experimental-refused': server({ experimental_backends: false }, {}, { experimental: 'refused' }),
    // SET-ADV-17: which server GAIA uses: its own, yours, set by LEMONADE_BASE_URL, an ignored env address, and a failed read.
    'adv-target-own': server({}),
    'adv-target-yours': server(YOURS_INFO, YOURS),
    'adv-target-env': server({ owner: 'user', base_url: 'http://10.0.0.5:13305' }, { mode: 'external', source: 'env', base_url: 'http://10.0.0.5:13305' }),
    'adv-target-env-ignored': server({}, { env_url_ignored: 'http://10.0.0.5:13305' }),
    'adv-target-error': server({}, {}, { override: { getLemonadeTarget: () => Promise.reject(new GaiaApiError(500, 'Target unreadable')) } }),
    // SET-ADV-19: Use GAIA's own from your server (`#tap=advanced-use-own`): switching, refused by the PC, and failed with the PC's reason behind Details.
    'adv-target-use-own-switching': server(YOURS_INFO, YOURS, { override: { setLemonadeTarget: never } }),
    'adv-target-use-own-refused': server(YOURS_INFO, YOURS, { override: { setLemonadeTarget: refused } }),
    'adv-target-use-own-failed': server(YOURS_INFO, YOURS, { override: { setLemonadeTarget: () => Promise.reject(new GaiaApiError(502, "GAIA couldn't switch servers on the PC. Open Settings › Advanced on the PC to see why.")) } }),
    // SET-ADV-18: Use my own server: empty, typed (key masked), the confirm sheet, then after `#tap=own-server-confirm` the one
    // failure sentence for any failed check, the wait after a second try within 10 s, and the PC's refusal. Active is adv-target-yours.
    'adv-own-server-form': server({}),
    'adv-own-server-filled': server({}, {}, { ownServer: { url: OWN_URL, key: 'lemonade-key-7b3d' } }),
    'adv-own-server-confirm': server({}, {}, { ownServer: { url: OWN_URL, key: 'lemonade-key-7b3d', confirming: true } }),
    'adv-own-server-probe-failed': server({}, {}, { ownServer: { url: OWN_URL, confirming: true }, override: { setLemonadeTarget: () => Promise.reject(new GaiaApiError(422, PROBE_ERROR)) } }),
    'adv-own-server-needs-key': server({}, {}, { ownServer: { url: OWN_URL, confirming: true }, override: { setLemonadeTarget: () => Promise.reject(new GaiaApiError(422, PROBE_ERROR, undefined, undefined, { code: 'server_needs_key', status: null })) } }),
    'adv-own-server-too-soon': server({}, {}, { ownServer: { url: OWN_URL, confirming: true }, override: { setLemonadeTarget: () => Promise.reject(new GaiaApiError(429, 'This was just tried. Wait 7 s, then try again.')) } }),
    'adv-own-server-refused': server({}, {}, { ownServer: { url: OWN_URL, confirming: true }, override: { setLemonadeTarget: refused } }),
    'adv-own-server-saved-key': server({}, { api_key_stored: true, saved_base_url: OWN_URL }),
    // SET-ADV-20: the Custom model ID card is closed until tapped (`#tap=advanced-custom-toggle`): empty, a saved ID the server lists, one it doesn't, one it couldn't check, and refused.
    'adv-custom-empty': advanced({}),
    'adv-custom-saved': advanced({ custom_model: 'Qwen3-4B-Instruct-2507-GGUF', model_status: { checked: true, found: true, downloaded: true, loaded: false } }),
    'adv-custom-unlisted': advanced({ custom_model: 'user.missing-GGUF', model_status: { checked: true, found: false, downloaded: false, loaded: false } }),
    'adv-custom-unchecked': advanced({ custom_model: 'user.maybe-GGUF', model_status: { checked: false, found: false, downloaded: false, loaded: false } }),
    // SET-ADV-24: an ID over 256 characters is refused in the app's language, and Save is off.
    'adv-custom-invalid': { ...advanced({ custom_model: `user.${'long-model-name-'.repeat(20)}GGUF` }), target: 'custom-model' },
    'adv-custom-pc-only': { section: 'advanced', gpuMemory: GPU, data: { settings: SETTINGS }, override: { getSettings: refused } },
    // MEM-61: Fast and light can't use the embedder; the pane says so and links to Agent & model.
    // A PC with one agent: chat summaries and the search model, and what each search matches. An older PC on Fast and light leaves both out.
    'mem-one-agent': embedderScene(EMBEDDER, { data: { memorySettings: { memory_enabled: true, mcp_memory_enabled: false, system_discovery_consent: false }, memoryEmbedder: EMBEDDER, settings: SETTINGS, agentPrograms: ONE_AGENT } }),
    'mem-fast-agent': embedderScene(EMBEDDER, { data: { memorySettings: { memory_enabled: true, mcp_memory_enabled: false, system_discovery_consent: false }, memoryEmbedder: EMBEDDER, settings: SETTINGS, agentPrograms: TWO_AGENTS } }),
    // SET-ADV-21, 22 moved to Developer (SET-DEV-01): Dynamic tools (writable) and MCP servers (open when one failed).
    'dev-dynamic-on': developer({ dynamic_tools: true }),
    'dev-dynamic-locked': developer({ dynamic_tools: true, dynamic_tools_locked: true }),
    'dev-mcp-failed': developer({}, MCP_FAILED),
    'dev-mcp-ok': developer({}, MCP_OK),
    // SET-DEV-01: developer mode is read-only here: off, running, blocked by the model, no model, Fast and light, and locked by GAIA_DEVELOPER_MODE.
    'dev-off': developer({}),
    'dev-running': developer({ developer_mode: true, developer_coder_models: ['Qwen3.6-35B-A3B-GGUF'], developer_coder_model: 'Qwen3.6-35B-A3B-GGUF', developer_coder_claude_code_installed: true }),
    'dev-blocked-model': developer({ developer_mode: true, developer_mode_blocked_by: 'model', developer_mode_chat_model: 'Gemma-4-E4B-it-GGUF' }),
    'dev-blocked-no-model': developer({ developer_mode: true, developer_mode_blocked_by: 'model' }),
    'dev-blocked-harness': developer({ developer_mode: true, developer_mode_blocked_by: 'harness' }, undefined, TWO_AGENTS),
    'dev-locked': developer({ developer_mode: true, developer_mode_locked: true }),
    'dev-claude-gone': developer({ developer_mode: true, developer_coder: 'claude-code' }),

    // SET-ADV-06, 07: the status card's model actions: not downloaded (Download), another model loaded or a window too small (Load model).
    'adv-not-downloaded': running({ model_loaded: null, model_downloaded: false }),
    'adv-wrong-model': running({ model_loaded: 'Llama-3.2-3B-Instruct-GGUF', expected_model_loaded: false }),
    // SET-ADV-01: the server isn't running and says why: "Could not query it: {reason}".
    'adv-query-failed': running({ lemonade_running: false, lemonade_error: 'connect ECONNREFUSED 192.168.1.20:13305', model_loaded: null }),
    'adv-small-context': running({ context_size_sufficient: false, model_context_size: 4096 }),
    // SET-ADV-08: More details is closed until opened (`#expand`); the second warns on a CPU device and a small window.
    'advanced-top': { ...running({}), data: { modelServer: SERVER, lemonadeTarget: TARGET } },
    'adv-details': running({}),
    'adv-details-warn': running({ model_device: 'cpu', context_size_sufficient: false, model_context_size: 4096 }),
    // SET-ADV-10: the PC doesn't answer the status read.
    'adv-unreachable': { ...running({}), override: { getSystemStatus: () => Promise.reject(new GaiaNetworkError('http://pc.local:4200', new Error('Network request failed'))) } },

    // SET-PERM-01, PRM-24: the lede and the default-mode switch. `#tap=permissions-default-mode-full_access`, then "Turn on full access for new chats": the PC refuses a phone, so Ask stays chosen and the PC-only notice shows.
    'perm-default': { section: 'permissions', gpuMemory: GPU, data: { sessions: [], defaultPermissionMode: 'ask', defaultModePcOnly: true } },
    // SET-PERM-03: the full-access warning confirm, open on arrival (the same sheet `#tap=permissions-default-mode-full_access` opens).
    'perm-full-confirm': { section: 'permissions', gpuMemory: GPU, confirmFullAccess: true, data: { sessions: [], defaultPermissionMode: 'ask' } },
    // SET-PERM-05: Chats with extra access, seeded with a full-access chat, a chat with two grants and one with one grant.
    // SET-PERM-06: `#tap=perm-chat-menu-a,perm-chat-turn-off-full`. SET-PERM-07: `#tap=perm-grant-revoke-a-0` (grant index within the chat; Chat b's second is `perm-grant-revoke-b-1`).
    // SET-PERM-08: `#tap=perm-chat-menu-b,perm-chat-revoke-all`.
    'perm-chats': { section: 'permissions', gpuMemory: GPU, data: PERM_CHATS },
    // PRM-33: Allowed in every chat, three saved answers (one a long unbroken path that wraps beside its Remove), Remove all under them. `#tap=saved-grant-remove-0` takes one out.
    'perm-saved': { section: 'permissions', gpuMemory: GPU, data: { ...PERM_CHATS, savedGrants: SAVED_GRANTS } },
    // PRM-33: the same list on a device the PC didn't allow: `#tap=saved-grant-remove-0`, the PC refuses, Remove goes and the PC-only notice shows.
    'perm-saved-pc-only': { section: 'permissions', gpuMemory: GPU, data: { sessions: [], defaultPermissionMode: 'ask', savedGrants: SAVED_GRANTS, savedGrantsPcOnly: true } },
    // PRM-32: new chats start in Auto (three-way picker with Auto chosen); a chat in Auto in the list, with its Turn off Auto button.
    'perm-default-auto': { section: 'permissions', gpuMemory: GPU, data: { ...PERM_CHATS, permissions: { a: 'auto', b: 'ask', c: 'full_access' }, defaultPermissionMode: 'auto' } },
    // New chats start in Full access: the line under it says chats started on a phone start in Ask.
    'perm-default-full': { section: 'permissions', gpuMemory: GPU, data: { sessions: [], defaultPermissionMode: 'full_access' } },
    // PRM-34: a chat in Workspace in the list, with its Turn off Workspace button (`#tap=perm-chat-menu-a,perm-chat-turn-off-workspace` from its menu); New chats start in keeps its three modes, as on the PC.
    'perm-workspace': { section: 'permissions', gpuMemory: GPU, data: { ...PERM_CHATS, permissions: { a: 'workspace', b: 'ask', c: 'full_access' }, workspaceFolders: { a: ['/Users/Shared/GAIA demo/Documents/Quarterly reports'] } } },
    // SET-IMAGE-01: the normal pane; the chat model can't make images; no image model; the saved one gone (with others, and with none).
    'images-normal': { section: 'images', gpuMemory: GPU, data: { imageSettings: IMAGES, providerModels: CHAT_NAMES } },
    'images-chat-model-too-small': { section: 'images', gpuMemory: GPU, data: { imageSettings: { ...IMAGES, chat_model_creates_images: false }, providerModels: CHAT_NAMES } },
    'images-pictures-off': { section: 'images', gpuMemory: GPU, data: { imageSettings: { ...IMAGES, pictures_turned_off: true }, providerModels: CHAT_NAMES } },
    'images-no-models-only': { section: 'images', gpuMemory: GPU, data: { imageSettings: { ...IMAGES, models: [] }, providerModels: CHAT_NAMES } },
    'images-no-models': { section: 'images', gpuMemory: GPU, data: { imageSettings: { ...IMAGES, models: [], model_available: false }, providerModels: CHAT_NAMES } },
    'images-model-gone': {
        section: 'images', gpuMemory: GPU,
        data: { imageSettings: { ...IMAGES, model: 'Flux-Schnell-GGUF', model_available: false, models: [imageModel('Z-Image-Turbo'), imageModel('SDXL-Turbo', { downloaded: false, downloads_on_first_use: true, size_gb: 6.9 })] }, providerModels: CHAT_NAMES },
    },
    // SET-IMAGE-02: the chosen image model isn't downloaded; it downloads (40%); the download failed; the PC refuses this phone's download (`#tap=images-download`).
    'images-not-downloaded': { section: 'images', gpuMemory: GPU, data: { imageSettings: sdxlIdle(), providerModels: CHAT_NAMES } },
    'images-downloading': { section: 'images', gpuMemory: GPU, data: { imageSettings: sdxlIdle({ model_name: 'SDXL-Turbo', state: 'downloading', percent: 40 }), providerModels: CHAT_NAMES } },
    'images-download-failed': { section: 'images', gpuMemory: GPU, data: { imageSettings: sdxlIdle({ model_name: 'SDXL-Turbo', state: 'error', message: 'Not enough free disk space.' }), providerModels: CHAT_NAMES } },
    'images-download-refused': { section: 'images', gpuMemory: GPU, data: { imageSettings: sdxlIdle(), providerModels: CHAT_NAMES, modelDownloadError: new GaiaApiError(403, PC_ONLY_REFUSAL) } },
    'images-unreachable': { section: 'images', gpuMemory: GPU, override: { getImageSettings: () => Promise.reject(new GaiaApiError(503, 'Lemonade is not running at http://localhost:13305')) } },
    // SET-VOICE-08: the PC says read aloud is unavailable; the pane shows only the notice.
    'read-aloud-unavailable': { section: 'voice', gpuMemory: GPU, data: { ...voiceData(), speechSettings: { ...SPEECH, voices: [], available: false, unavailable_reason: 'No verified voice on this PC' } } },
    // VOX-11: Settings > Voice, loaded, on a phone with English on the device and voices for it.
    'voice-settings': { section: 'voice', gpuMemory: GPU, data: voiceData() },
    // The whole pane in its loaded state, under the short name the other panes' scenes use.
    voice: { section: 'voice', gpuMemory: GPU, data: voiceData() },
    'voice-push-to-talk': { section: 'voice', gpuMemory: GPU, data: { ...voiceData(), voiceSettings: { ...VOICE_SETTINGS, turn_taking: 'push_to_talk' } } },
    // VOX-19, SET-VOICE-02: the phone's own languages (two on the phone, two not downloaded) and voices; Arabic chosen though not downloaded shows the fix line; Spanish has no voice.
    'voice-phone-languages': { section: 'voice', gpuMemory: GPU, data: voiceData(), speech: 'ready', target: 'voice' },
    'voice-hands-free': { section: 'voice', gpuMemory: GPU, data: voiceData(), speech: 'ready' },
    'voice-auto-send': { section: 'voice', gpuMemory: GPU, data: voiceData(), speech: 'ready' },
    'voice-phone-not-downloaded': { section: 'voice', gpuMemory: GPU, data: voiceData(), speech: 'not-downloaded' },
    'voice-phone-no-voice': { section: 'voice', gpuMemory: GPU, data: voiceData(), speech: 'no-voice', target: 'voice' },
    // SET-MODEL-08: Fireworks blocked by Local only, shown on its own tab.
    'model-local-only-blocked': { section: 'model', provider: 'fireworks', gpuMemory: GPU, data: { providers: blockedProviders } },
    // A PC with one agent: its card shows only when the program is missing, from another release, or downloading.
    'model-one-agent': { section: 'model', gpuMemory: GPU, data: { ...local([HAVE]) } },
    'model-one-agent-missing': { section: 'model', gpuMemory: GPU, data: { ...local([HAVE]), agentPrograms: ONE_MISSING } },
    'model-one-agent-outdated': { section: 'model', gpuMemory: GPU, data: { agentPrograms: withAgent(ONE_AGENT, { can_download: true, update_available: true, version: '0.28.1' }) } },
    'model-one-agent-downloading': { section: 'model', gpuMemory: GPU, data: { agentPrograms: { ...ONE_MISSING, download: AGENT_DOWNLOADING }, agentDownloads: [AGENT_DOWNLOADING] } },
    // SET-MODEL-39: an older PC's Agent choice. gaiacpp in use; one downloading (followed from the PC); its download failed
    // (Details, Retry, Python stays); gaiacpp the PC can't reach the download server for; and a saved agent this version
    // can't run (nothing selected).
    'model-agent-gaiacpp': { section: 'model', gpuMemory: GPU, data: { ...local([HAVE]), agentPrograms: agentListing('gaiacpp', { installed: true, can_download: false }) } },
    'model-agent-downloading': { section: 'model', gpuMemory: GPU, data: { agentPrograms: { ...OLD_PC_AGENTS, download: AGENT_DOWNLOADING }, agentDownloads: [AGENT_DOWNLOADING] } },
    'model-agent-download-failed': {
        section: 'model', gpuMemory: GPU,
        data: { agentPrograms: { ...OLD_PC_AGENTS, download: AGENT_DOWNLOADING }, agentDownloads: [{ ...AGENT_DOWNLOADING, state: 'failed', error: 'gaiacpp-0.4.1-macos-arm64.tar.gz: checksum does not match the release manifest' }] },
    },
    'model-agent-interrupted': {
        section: 'model', gpuMemory: GPU,
        data: { agentPrograms: { ...OLD_PC_AGENTS, download: AGENT_DOWNLOADING }, agentDownloads: [{ state: 'idle', bytes_done: 0, bytes_total: null, error: null }] },
    },
    'model-agent-outdated': { section: 'model', gpuMemory: GPU, agentCompareOpen: true, data: { agentPrograms: agentListing('gaiapy', { installed: true, can_download: true, update_available: true, version: '0.4.0', release_version: '0.4.1' }) } },
    // SET-SETUP-01: the chat model in use failed to restore, so Setup does not say Ready.
    'setup-chat-unusable': { section: 'setup', gpuMemory: GPU, data: { activeModel: { provider: 'fireworks', model: 'fireworks.deepseek-v4p1-flash', display_name: 'DeepSeek V4.1 Flash', label: 'DeepSeek V4.1 Flash', remote: true, is_default: true, restore: { status: 'failed', message: "Couldn't restore your last model, deepseek-v4p1-flash: it has no working key. Pick a model to continue.", model: 'deepseek-v4p1-flash', reason: 'it has no working key', reason_code: 'no_key', model_id: 'fireworks.deepseek-v4p1-flash' } } } },
    'model-agent-compare': { section: 'model', gpuMemory: GPU, agentCompareOpen: true, data: { agentPrograms: OLD_PC_AGENTS } },
    'model-agent-blocked': { section: 'model', gpuMemory: GPU, data: { agentPrograms: agentListing('gaiapy', { can_download: false, size_bytes: null, unavailable_reason: "GAIA couldn't reach the download server.", unavailable_code: 'unreachable' }) } },
    // MS-AGENT-01: saved gaiapy, but a terminal session started gaiacpp; the note says so (route /dev/settings, scene model-agent-running-other).
    'model-agent-running-other': { section: 'model', gpuMemory: GPU, data: { agentPrograms: { ...agentListing('gaiapy', { installed: true, can_download: false }), running: 'gaiacpp' } } },
    'model-agent-unknown': { section: 'model', gpuMemory: GPU, data: { agentPrograms: { ...OLD_PC_AGENTS, current: 'gaiacode' } } },
    // SET-MODEL-09: the providers call fails; the notice has Check again.
    'model-providers-offline': { section: 'model', gpuMemory: GPU, override: { listProviderSummaries: () => Promise.reject(new GaiaNetworkError('http://pc.local:4200/api/providers', new Error('Network request failed'))) } },
    // SET-NAV-04: Model opened from Privacy on the Cloud key row: "Back to Privacy" shows under the header and the target flashes.
    'nav-back-link': { section: 'model', target: 'cloud-key', provider: 'fireworks', from: 'privacy', gpuMemory: GPU },
    // SET-NAV-05: a pane that throws: the section's error fallback with Try again and Reload.
    'nav-crash': { section: 'general', crash: true, gpuMemory: GPU },

    // SET-SKILL-10: long descriptions are cut with Show more; always-on rows carry the tag.
    'skills-long': {
        section: 'skills', gpuMemory: GPU,
        data: {
            skills: {
                skills: [
                    { ...skill('gh-cli'), always_on: true, description: 'Work with GitHub from the terminal: issues, pull requests, releases and checks, signed in with the gh command already on this PC.' },
                    { ...skill('web-research'), description: 'Use web-research for a task when a question needs fresh sources, then cite the pages it read in the reply.' },
                    skill('summarize'),
                ],
                invalid: {},
            },
        },
    },
    // SET-SKILL-11: skills the PC could not read, under the list.
    'skills-skipped': {
        section: 'skills', gpuMemory: GPU,
        data: {
            skills: {
                skills: [skill('summarize')],
                invalid: {
                    'skills/long-one': 'description is 2048 characters, over the limit',
                    'skills/bare': "'description' is missing",
                    'skills/odd': 'not valid YAML',
                },
            },
        },
    },
    // SET-SKILL-12: Remove shows on skills the person added only; the confirm and its failure open from the Remove tap.
    'skills-remove': {
        section: 'skills', gpuMemory: GPU,
        data: { skills: { skills: [skill('summarize'), { ...skill('meeting-notes'), source: 'user' } as SkillInfo], invalid: {} } },
    },
    'skills-remove-failed': {
        section: 'skills', gpuMemory: GPU,
        data: {
            skills: { skills: [skill('summarize'), { ...skill('meeting-notes'), source: 'user' } as SkillInfo], invalid: {} },
        },
        override: { removeSkill: () => Promise.reject(new GaiaApiError(500, 'Permission denied: ~/.gaia/skills/meeting-notes')) },
    },
    // Add skills from a link: a mix of new, update, review, code, blocked, elsewhere and unreadable skills; code unticked.
    'skills-link-mix': linkScene({ read: LINK_URL }),
    // The same link with Include skills with code ticked: the code skills can be picked.
    'skills-link-code': linkScene({ read: LINK_URL, allowCode: true }),
    // What was added, updated and not added.
    // Add pressed with a code skill picked: the stacked "Add skills that run code?" confirm.
    'skills-link-confirm': linkScene({ read: LINK_URL, allowCode: true, confirm: true }),
    'skills-link-result': linkScene({ read: LINK_URL, allowCode: true, add: true }),
    'skills-add': { section: 'skills', gpuMemory: GPU, skillsAdd: true, data: { skills: { skills: [skill('summarize')], invalid: {} } } },
    // SET-GEN-04 to 07: a saved custom accent and tint, so Custom is selected and the Colors disclosure opens with Accent, Background tint and Reset.
    'general-custom-colors': { section: 'general', gpuMemory: GPU, appearance: { palette: 'custom', custom: { accent: '#C2410C', base: '#44403C' } } },
    // The full-screen cover after an English to Arabic pick (Android has Close and Cancel; iOS only Cancel).
    'lang-switch-ar-android': { section: 'general', gpuMemory: GPU, languageSwitch: 'android' },
    'lang-switch-en-android': { section: 'general', gpuMemory: GPU, languageSwitch: 'android', languageSwitchTo: 'en' },
    'lang-switch-system-ar': { section: 'general', gpuMemory: GPU, languageSwitch: 'android', languageSwitchSystem: true },
    'lang-switch-ar-ios': { section: 'general', gpuMemory: GPU, languageSwitch: 'ios' },
    // SET-PRIV-06: the Delete chats card with chats (`#tap=privacy-delete-all` opens the confirm sheet), and with none.
    'privacy-delete': { section: 'privacy', gpuMemory: GPU, data: { settings: SETTINGS, sessions: [chat('a'), chat('b'), chat('c')] } },
    // SET-PRIV-09: the PC reports its data folder, so Where your data is shows the Data folder row.
    'privacy-data-folder': { section: 'privacy', gpuMemory: GPU, status: { ...RUNNING, data_dir: '/Users/Shared/gaia-demo/.gaia' } as SystemStatus, data: { settings: SETTINGS, sessions: [chat('a'), chat('b'), chat('c')] } },
    // SET-PRIV-08: Local only turned on (`#tap=privacy-local-only`) while the model server is down.
    'privacy-server-down': {
        section: 'privacy',
        gpuMemory: GPU,
        data: { settings: SETTINGS, ...local([model('Qwen3.6-35B-A3B-GGUF', { display_name: 'Qwen 3.6 35B A3B' })]) },
        override: {
            setNetworkPolicy: async () => ({
                ...SETTINGS,
                network_policy: 'local_ai_only',
                policy_notices: [{ code: 'saved_models_not_checked', cause: 'model_server_down', severity: 'warning', models: ['Qwen3.6-35B-A3B-GGUF'] }],
            }),
        },
    },
    // SET-PRIV-09: Delete old chats at 90 days, editable (`#tap=privacy-retention-toggle` opens it; `#tap=retention-save` after a change shows the saved line).
    'privacy-retention': { section: 'privacy', gpuMemory: GPU, data: { settings: SETTINGS, chatRetention: { days: 90 } } },
    'privacy-retention-off': { section: 'privacy', gpuMemory: GPU, data: { settings: SETTINGS, chatRetention: { days: 0 } } },
    // The PC refuses the write (`#tap=privacy-retention-toggle`, change the days, `#tap=retention-save`): the PC-only notice, value unchanged.
    // Turning deletion on asks first: `#tap=privacy-retention-toggle,retention-enabled,retention-save` opens the confirm sheet (30 days).
    'privacy-retention-confirm': { section: 'privacy', gpuMemory: GPU, data: { settings: SETTINGS, chatRetention: { days: 0 } } },
    'privacy-retention-refused': { section: 'privacy', gpuMemory: GPU, data: { settings: SETTINGS, chatRetention: { days: 90 } }, override: { setChatRetention: refused } },
    // The Undo history disclosure with its days and MB limits (`#tap=privacy-undo-toggle` opens it).
    'privacy-undo': { section: 'privacy', gpuMemory: GPU, data: { settings: SETTINGS, undoSettings: { retention_days: 14, max_mb: 500, used_bytes: 73400320, turns: 12, path: '/Users/Shared/gaia-demo/.gaia/undo' } } },
    'privacy-delete-none': { section: 'privacy', gpuMemory: GPU, data: { settings: SETTINGS, sessions: [] } },
    // SET-MEM-05: summarize long chats on, off, in Light mode and locked by the environment variable.
    'memory-summarize': embedderScene(EMBEDDER),
    'memory-summarize-off': embedderScene(EMBEDDER, { data: { memorySettings: { memory_enabled: true, mcp_memory_enabled: false, system_discovery_consent: false }, memoryEmbedder: EMBEDDER, settings: { ...SETTINGS, history_compaction: false } } }),
    'memory-summarize-locked': embedderScene(EMBEDDER, { data: { memorySettings: { memory_enabled: true, mcp_memory_enabled: false, system_discovery_consent: false }, memoryEmbedder: EMBEDDER, settings: { ...SETTINGS, history_compaction_locked: true } } }),
    // SET-MODEL-45: the context cap: none, a saved one, and a rejected one (`#tap=ctx-cap`, pick 8K).
    'cap-empty': capScene({}),
    'cap-set': capScene({ max_context_tokens: 32768, note: 'The cap is below Gemma 4 E4B’s smallest window, so it loads at 32K.' }),
    'cap-invalid': capScene({}, { override: { setContextCap: rejectCap } }),
    // SET-MODEL-03: 32K chosen, the model still at 64K, after GAIA stopped waiting for it to report back at 32K.
    'ctx-reload-unconfirmed': { section: 'model', target: 'ctx-size', gpuMemory: GPU, data: { contexts: { [CHAT_MODEL]: { ...CONTEXT, chosen: 32768 } } }, reloadUnconfirmed: 32768 },
    // SET-MODEL-46: Reading images in Image creation: chosen by GAIA, one picked, and a PC that refuses this phone (`#tap=vision-model`, pick a model).
    'vision-auto': visionScene(null),
    'vision-chosen': visionScene('Qwen3.6-35B-A3B-GGUF'),
    'vision-refused': visionScene(null, { override: { chooseSetupVisionModel: refused } }),
    // SET-MODEL-44: the thinking level with levels, a saved level, a stale one the model no longer takes, and none (hidden).
    'thinking-levels': thinkingScene(THINK),
    'thinking-saved': thinkingScene({ ...THINK, chosen: 'high' }),
    'thinking-stale': thinkingScene({ ...THINK, chosen: null, stale: 'xhigh' }),
    'thinking-hidden': thinkingScene(NO_LEVELS),
    // MEM-61: the embedder setting in its normal state, then unproven NPU, no NPU, not downloaded, checking, applying and a refused change.
    'memory-embedder': embedderScene(EMBEDDER),
    'memory-embedder-unproven': embedderScene({ ...EMBEDDER, options: [{ ...EMBEDDER.options[0]!, present: true }, EMBEDDER.options[1]!] }),
    'memory-embedder-no-npu': embedderScene({ ...EMBEDDER, options: [{ ...EMBEDDER.options[0]!, reason: 'No NPU on this PC' }, EMBEDDER.options[1]!] }),
    'memory-embedder-not-downloaded': embedderScene({ ...EMBEDDER, options: [EMBEDDER.options[0]!, { ...EMBEDDER.options[1]!, downloaded: false }] }),
    'memory-embedder-checking': embedderScene(EMBEDDER, { override: { getMemoryEmbedder: never } }),
    // `#tap=memory-embedder,memory-embedder-option-npu` picks the NPU on a PC whose NPU embedder is proven.
    'memory-embedder-applying': embedderScene(EMBEDDER_NPU_OK, { override: { setMemoryEmbedder: never } }),
    'memory-embedder-refused': embedderScene(EMBEDDER_NPU_OK, { override: { setMemoryEmbedder: () => Promise.reject(new GaiaApiError(409, 'A reply is running. Change the embedder once it finishes.')) } }),
    // The model list read fails with the PC's own text: `#tap=local-models-toggle` opens Models on this PC, whose notice keeps that text on its own line.
    'model-plan-failed': {
        section: 'model', target: 'models-on-pc', gpuMemory: GPU, data: local([HAVE]),
        override: { getSetupPlan: () => Promise.reject(new GaiaApiError(500, 'lemond is not responding: connection refused')) },
    },
    // Six chats the PC refuses to delete: `#tap=privacy-delete-all,privacy-delete-confirm` shows the plain sentence over five "title: reason" lines and "+1 more".
    'privacy-delete-failed': {
        section: 'privacy', gpuMemory: GPU,
        data: {
            settings: SETTINGS,
            sessions: ['a', 'b', 'c', 'd', 'e', 'f'].map(chat),
            deleteSessionErrors: Object.fromEntries(['a', 'b', 'c', 'd', 'e', 'f'].map((id) => [id, new GaiaApiError(500, `chat ${id} is open on the PC`)])),
        },
    },
    // SET-MODE-01: Settings › Run mode. Local in use (`#tap=run-mode-use-cloud` shows the cloud consent); Cloud in use with
    // a customized chat model (Reset enabled); Cloud with no key; Local only on; Local's model not downloaded; the read failing.
    'mode-local': modeScene({}),
    // A reply is being written: the notice says modes change when it finishes, and the switch buttons are off.
    'mode-reply-running': modeScene({}, { override: { getActiveRuns: async () => ({ session_ids: ['dev'], queued: [], awaiting_user: {} }) } }),
    'mode-fast-agent': modeScene({ runModes: fastModes(), agentPrograms: TWO_AGENTS }),
    'mode-cloud-in-use': modeScene({ runModes: runModes(true, CHAT_MODEL, true), activeModel: { provider: 'fireworks', model: 'fireworks.kimi-k2', display_name: 'Kimi K2', label: null, remote: true, is_default: false, downloaded: true } }),
    'mode-lost': modeScene({ activeModel: LOST_ACTIVE, runModes: { ...runModes(false), active: null, modes: runModes(false).modes.map((m) => ({ ...m, active: false })) } }),
    'model-lost': { section: 'model', gpuMemory: GPU, data: { providers: providers(false), ...local([HAVE]), activeModel: LOST_ACTIVE } },
    'mode-untested': modeScene({ runModes: runModes(false, UNTESTED.id), providerModels: { ...cloud(FIREWORKS_MODELS).providerModels, local: { provider: 'local', models: [...MODE_LOCAL, UNTESTED] } } }),
    'mode-no-key': modeScene({ providers: providers(false) }),
    'mode-local-only': modeScene({ providers: blockedProviders }),
    'mode-not-downloaded': modeScene({ runModes: runModes(false, WANT.id) }),
    'mode-load-failed': modeScene({}, { override: { getRunModes: () => Promise.reject(new GaiaApiError(500, 'config.json is not valid JSON')) } }),
    // SET-FEAT-01/02: Features. Automatic picked Light for a 16 GB PC; Balanced chosen with Image reading turned off (Customize
    // opens by itself); a chat answering; a full PC; the read failing. `#tap=features-modes` rows send PUT /api/harness,
    // and in 'features-refused' the PC answers that a chat is answering. In 'features-applying' the PC never answers:
    // tap `#tap=features-modes-option-balanced` and the Balanced row keeps its spinner.
    'features-auto': { section: 'features', gpuMemory: GPU, data: { harness: harnessIn('light') } },
    'features-applying': { section: 'features', gpuMemory: GPU, data: { harness: harnessIn('light') }, override: { updateHarness: never } },
    'features-customized': {
        section: 'features', gpuMemory: GPU,
        data: { harness: harnessIn('balanced', { auto: false, auto_reason: null, recommended: 'light', overrides: { image_reading: false }, parts: { ...FULL_HARNESS.modes.balanced, image_reading: false }, saved_mb: 2150 }) },
    },
    // The reasons per part: Automatic left Pictures off for the chat model, Email is on but not reliable on it, and the model isn't measured.
    'features-reasons': {
        section: 'features', gpuMemory: GPU,
        data: { harness: harnessIn('balanced', { model_off: ['pictures'], unreliable: { pictures: 'failed_tests', email: 'not_tested' }, measured: false, parts: { ...FULL_HARNESS.modes.balanced, email: true } }) },
    },
    'features-busy': { section: 'features', gpuMemory: GPU, data: { harness: harnessIn('light', { busy: true }) } },
    'features-full': { section: 'features', gpuMemory: GPU, data: { harness: FULL_HARNESS } },
    'features-refused': {
        section: 'features', gpuMemory: GPU,
        data: { harness: harnessIn('light'), harnessError: new GaiaApiError(409, 'GAIA is answering in a chat.', undefined, undefined, { status: 'features_chat_busy' }) },
    },
    'features-load-failed': { section: 'features', gpuMemory: GPU, data: { harness: new GaiaApiError(500, 'harness_modes.json is not valid JSON') } },
    // SET-MEM-04: Memory is off under Features, so the switch is held and the notice links to Features.
    'memory-off-in-features': {
        section: 'memory', gpuMemory: GPU,
        data: { harness: harnessIn('light'), memorySettings: { memory_enabled: true, mcp_memory_enabled: false, system_discovery_consent: false }, memoryEmbedder: EMBEDDER, settings: SETTINGS },
    },
    // The read-aloud settings read fails with the PC's own text, kept on the detail line.
    'read-aloud-load-failed': { section: 'voice', gpuMemory: GPU, data: voiceData(), override: { getSpeechSettings: () => Promise.reject(new GaiaApiError(500, 'speech service is not running')) } },
};

export function settingsSceneClient(scene: SettingsScene): GaiaClient {
    const client = createFakeClient({
        ...COMMON, spending: spent({}), contexts: { [CHAT_MODEL]: CONTEXT }, contextCap: CAP, thinking: { [CHAT_MODEL]: NO_LEVELS }, gpuMemory: scene.gpuMemory, ...(scene.status ? { status: scene.status } : {}), ...scene.data,
    });
    const hung = scene.hang ? (scene.hang === 'download' ? { downloadModel: never } : { selectModel: never }) : {};
    return { ...client, ...hung, ...scene.override };
}
