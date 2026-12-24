// Copyright(C) 2026 Advanced Micro Devices, Inc. All rights reserved.
// SPDX-License-Identifier: MIT

import { FLAGSHIP_AGENT_ID } from '@webui/utils/newTask';

import type {
    ConnectorRow,
    GaiaClient,
    HarnessView,
    ImageSettings,
    ProviderModel,
    SessionEnvironment,
    Settings,
    SetupPlan,
    SpendingReport,
    SpeechSettings,
    SystemStatus,
    UsageReport,
    VoiceSettings,
} from '@/api/client.types';
import { GaiaApiError } from '@/api/errors';

import { DOCUMENTS } from './sample/files';

const GB = 1024 ** 3;
const BIG = 'Qwen4-35B-A3B-GGUF';
const SMALL = 'Gemma-4-E4B-it-GGUF';
const IMAGE_MODEL = 'SDXL-Turbo';
const EMBEDDER = 'nomic-embed-text-v2-moe-GGUF';
const SPEECH_MODEL = 'Whisper-Large-v3-Turbo';
const SERVER_URL = 'http://127.0.0.1:13305';
const GIB_FREE = 74;

const model = (id: string, display_name: string, size_gb: number, over: Partial<ProviderModel> = {}): ProviderModel => ({
    id,
    display_name,
    size_gb,
    context_length: null,
    downloaded: true,
    labels: ['chat', 'vision', 'tool-calling'],
    rank: null,
    note: null,
    evidence: null,
    recipe: 'llamacpp',
    state: 'downloaded',
    fits: true,
    available: true,
    support: 'verified',
    custom: false,
    ...over,
});
const MODELS = [
    model(BIG, 'Qwen4 35B A3B', 37.1),
    model(SMALL, 'Gemma 4 E4B', 6),
    model('Qwen3.5-4B-GGUF', 'Qwen3.5 4B', 3.4, { downloaded: false, state: 'not_downloaded' }),
];

/** The sample PC: a Ryzen AI Max with 128 GB, set up and idle. */
export const STATUS: SystemStatus = {
    lemonade_running: true,
    model_loaded: BIG,
    embedding_model_loaded: true,
    disk_space_gb: 512,
    memory_available_gb: GIB_FREE,
    initialized: true,
    version: '',
    lemonade_version: null,
    model_size_gb: 37.1,
    model_device: 'gpu',
    model_context_size: 131072,
    model_labels: ['chat', 'vision', 'tool-calling'],
    gpu_name: 'AMD Radeon 8060S',
    gpu_vram_gb: 96,
    tokens_per_second: null,
    time_to_first_token: null,
    processor_name: 'AMD Ryzen AI Max+ 395',
    context_size_sufficient: true,
    model_downloaded: true,
    default_model_name: BIG,
    default_model_size_gb: 37.1,
    lemonade_url: null,
    expected_model_loaded: true,
    download_progress: null,
    init_state: 'ready',
    active_profile: '',
};

const SETTINGS: Settings = {
    custom_model: null,
    model_status: null,
    dynamic_tools: false,
    dynamic_tools_locked: false,
    history_compaction: true,
    history_compaction_locked: false,
    developer_mode: false,
    developer_mode_locked: false,
    developer_mode_blocked_by: '',
    developer_mode_chat_model: null,
    developer_mode_recommended_model: '',
    developer_settings_error: '',
    developer_coder: 'gaia',
    developer_coder_model: '',
    developer_coder_models: [],
    developer_coder_claude_code_installed: false,
    agent_mode: 'manual',
    network_policy: 'cloud_allowed',
    flagship_agent: 'gaiacpp',
    gaiacpp_available: true,
};

const ALL_PARTS: HarnessView['parts'] = {
    memory: true, document_search: true, image_reading: true, web: true, skills: true, pictures: true, media: true, email: true, helpers: true, full_model_server: true,
};
const BOTH: HarnessView['harness'][] = ['gaiapy', 'gaiacpp'];
const HARNESS: HarnessView = {
    mode: 'full', auto: true, auto_reason: 'ram', recommended: 'full', recommended_reason: 'ram', ram_gb: 128, chat_model: 'Qwen4 35B A3B',
    image_reading_available: true, embedder_mb: 780, overrides: {}, parts: ALL_PARTS, base: ALL_PARTS, model_off: [], unreliable: {}, measured: true,
    part_ids: ['memory', 'document_search', 'image_reading', 'web', 'skills', 'pictures', 'media', 'email', 'helpers', 'full_model_server'],
    modes: {
        light: { ...ALL_PARTS, memory: false, document_search: false, image_reading: false, skills: false, pictures: false, media: false, email: false, helpers: false, full_model_server: false },
        balanced: { ...ALL_PARTS, pictures: false, media: false, email: false, helpers: false, full_model_server: false },
        full: ALL_PARTS,
    },
    applies_to: {
        memory: BOTH, document_search: BOTH, image_reading: BOTH, web: BOTH, skills: BOTH, pictures: BOTH, media: ['gaiapy'], email: ['gaiapy'], helpers: ['gaiacpp'], full_model_server: BOTH,
    },
    harness: 'gaiacpp', saved_mb: 0, mode_saved_mb: { light: 2930, balanced: 1090, full: 0 }, busy: false, notice: false,
};

const connector = (id: string, display_name: string, type: ConnectorRow['type'], category: string, description: string): ConnectorRow => ({
    id, display_name, type, category, description,
    icon: null, tier: '1', product_url: null, docs_url: null, configured: false, configurable: true, config_error: null, enabled: false, account_id: null, accounts: [],
    scopes: [], activations: {}, last_tested_at: null, mcp_env_keys: [], default_scopes: [], available_scopes: [], oauth_setup_fields: [],
});
const CONNECTORS = [
    connector('google', 'Google', 'oauth_pkce', 'productivity', 'Connect GAIA to your Google account for Gmail, Calendar, Drive, and more.'),
    connector('mcp-github', 'GitHub', 'mcp_server', 'dev-tools', 'Repos, PRs, issues, workflows — full GitHub access.'),
    connector('mcp-slack', 'Slack', 'mcp_server', 'communication', 'Read channels, threads, and DMs in your Slack workspace.'),
    connector('mcp-notion', 'Notion', 'mcp_server', 'productivity', 'Search, read and edit the Notion pages and databases you share with GAIA.'),
];

const NO_TOKENS = { answers: 0, tokens_in: 0, tokens_cached: 0, tokens_reuse_unknown: 0, tokens_out: 0, uncounted: 0 };

const dayAgo = (days: number) => new Date(Date.now() - days * 86_400_000).toISOString().slice(0, 10);

/** How the sample PC is set up. What the phone may change is kept until the demo ends; the rest needs a real PC. */
export class DemoPc {
    private settings = SETTINGS;
    private harness = HARNESS;
    private chat = BIG;
    private retention = 0;
    private undo = { retention_days: 30, max_mb: 500 };
    private cap: number | null = null;
    private readonly windows = new Map<string, number | null>();
    private readonly environments = new Map<string, SessionEnvironment>();
    private spendingLimit: number | null = null;
    private skills = ['summarize', 'research-report', 'file-ops'];
    private images: ImageSettings = {
        model: IMAGE_MODEL, size: null, steps: null, max_steps: 50, model_available: true, chat_model: BIG, chat_model_creates_images: true, pictures_turned_off: false,
        models: [{ id: IMAGE_MODEL, recipe: null, downloaded: true, downloads_on_first_use: false, size_gb: 6.5, default_size: '512x512', default_steps: 4, sizes: ['512x512', '1024x1024'] }],
    };
    private speech: SpeechSettings = {
        voice: 'af_heart', speed: 100, auto: false, min_speed: 50, max_speed: 200,
        voices: [
            { id: 'af_heart', name: 'Heart', accent: 'american', gender: 'female', quality: 'A' },
            { id: 'bf_emma', name: 'Emma', accent: 'british', gender: 'female', quality: 'A' },
        ],
    };
    private voice: VoiceSettings = {
        language: null, asr_model: 'auto', turn_taking: 'hands_free', silence_ms: 700, status_updates: true, captions: false, wake_word: false, volume: 80, chime: true,
    };

    private modelRows(): ProviderModel[] {
        return MODELS.map((m) =>
            m.id === this.chat
                ? { ...m, state: 'loaded', placement: { backend: 'vulkan', device: 'gpu', label: 'GPU (Vulkan)', source: 'reported', warning: null } }
                : m,
        );
    }

    private named(id: string): ProviderModel {
        const found = MODELS.find((m) => m.id === id);
        if (!found) throw new GaiaApiError(404, `Model ${id} not found`);
        return found;
    }

    private active() {
        const { display_name } = this.named(this.chat);
        return { provider: 'local', model: this.chat, display_name, label: display_name ?? null, remote: false, is_default: this.chat === BIG, downloaded: true };
    }

    private runModes() {
        const { display_name = this.chat } = this.named(this.chat);
        const local = (id: 'vision' | 'speech_to_text' | 'images', name: string, title: string, settings: 'images' | null = null) =>
            ({ id, place: 'local', model: name, display_name: title, unavailable: null, cloud_note: null, settings }) as const;
        return {
            active: 'local' as const,
            modes: [
                {
                    id: 'local' as const,
                    active: true,
                    chat: { model: this.chat, display_name, provider: 'local', provider_name: null, default_model: BIG, default_display_name: 'Qwen4 35B A3B', customized: this.chat !== BIG },
                    capabilities: [local('vision', this.chat, display_name), local('speech_to_text', SPEECH_MODEL, 'Whisper Large v3 Turbo'), local('images', IMAGE_MODEL, 'SDXL Turbo', 'images')],
                },
            ],
        };
    }

    private pickModel(id: string) {
        // Not on the sample PC yet, and a download needs a real one.
        if (!this.named(id).downloaded) throw new GaiaApiError(409, `${id} isn't downloaded.`);
        this.chat = id;
        return this.active();
    }

    private contextCap() {
        return { max_context_tokens: this.cap, min: 4096, max: 1048576, options: [8192, 16384, 32768, 65536, 131072, 262144], note: null };
    }

    private contextChoice(id: string) {
        const chosen = this.windows.get(id) ?? null;
        return {
            model: id, display_name: this.named(id).display_name ?? id, chosen, automatic: 131072, min: 4096, max_fit: 131072,
            options: [8192, 16384, 32768, 65536, 131072], loaded_ctx: id === this.chat ? (chosen ?? 131072) : null, memory_source: 'gpu', note: null,
        };
    }

    private environment(id: string): SessionEnvironment {
        return (
            this.environments.get(id) ?? {
                session_id: id,
                folders: [{ path: DOCUMENTS, name: 'Documents', kind: 'folder', source: 'gaia_documents', removable: false }],
                removed: [],
                internet: true,
                enforced: true,
                internet_enforced: true,
            }
        );
    }

    private setEnvironment(id: string, change: Partial<SessionEnvironment>): SessionEnvironment {
        const next = { ...this.environment(id), ...change };
        this.environments.set(id, next);
        return next;
    }

    private spending(): SpendingReport {
        return {
            month: dayAgo(0).slice(0, 7), total_usd: 0, turns: 0, unpriced_turns: 0, unreported_turns: 0, limit_usd: this.spendingLimit,
            state: this.spendingLimit === null ? 'no_limit' : 'ok', by_model: [], price_source: '', may_raise: true,
        };
    }

    private usage(days: number): UsageReport {
        return {
            days,
            since: dayAgo(days - 1),
            by_day: Array.from({ length: days }, (_, i) => ({ date: dayAgo(days - 1 - i), local: NO_TOKENS, cloud: NO_TOKENS })),
            totals: { local: NO_TOKENS, cloud: { ...NO_TOKENS, usd: 0, unpriced: 0 } },
            models: [],
            speed_by_day: [],
            rate_cards: [],
            price_source: '',
        };
    }

    private plan(): SetupPlan {
        return {
            lemonade: { mode: 'gaia', url: SERVER_URL, reachable: true },
            chat_model: { id: this.chat, user_set: this.chat !== BIG, size_gb: this.named(this.chat).size_gb ?? null, downloaded: true },
            recommended_model: BIG,
            decided_after_server: true,
            memory_gb: 96,
            memory_source: 'AMD Radeon 8060S',
            options: [],
            models: [],
            download_gb: 0,
            capacity_gb: 96,
            left_for_apps_gb: 32,
            catalog: [],
            components: [],
            vision_model: null,
            image_model: IMAGE_MODEL,
            npu: null,
        };
    }

    methods() {
        const answers = {
            getSystemStatus: async () => ({ ...STATUS, model_loaded: this.chat, model_size_gb: this.named(this.chat).size_gb ?? null }),
            getSettings: async () => this.settings,
            updateSettings: async (change) => {
                const { custom_model, ...rest } = change;
                this.settings = { ...this.settings, ...rest, ...(custom_model !== undefined ? { custom_model: custom_model || null } : {}) };
                return this.settings;
            },
            setNetworkPolicy: async (network_policy) => (this.settings = { ...this.settings, network_policy }),
            getAgentPrograms: async () => ({
                current: this.settings.flagship_agent,
                programs: BOTH.map((id) => ({ id, installed: true, size_bytes: null, can_download: false, unavailable_reason: null, unavailable_code: null })),
                download: { state: 'idle', bytes_done: 0, bytes_total: null, error: null },
            }),
            getAgentDownload: async () => ({ state: 'idle', bytes_done: 0, bytes_total: null, error: null }),
            getHarness: async () => this.harness,
            updateHarness: async ({ mode, overrides }) => {
                const size = mode === 'auto' ? HARNESS.recommended : mode;
                const base = HARNESS.modes[size];
                this.harness = { ...HARNESS, mode: size, auto: mode === 'auto', overrides, base, parts: { ...base, ...overrides }, saved_mb: HARNESS.mode_saved_mb[size] };
                return this.harness;
            },
            postHarnessNotice: async () => this.harness,
            getChatRetention: async () => ({ days: this.retention }),
            setChatRetention: async (days) => {
                this.retention = days;
                return { days, deleted: 0 };
            },
            getUndoSettings: async () => ({ ...this.undo, used_bytes: 0, turns: 0, path: `${DOCUMENTS}/GAIA` }),
            updateUndoSettings: async (retention_days, max_mb) => {
                this.undo = { retention_days, max_mb };
                return { ...this.undo, used_bytes: 0, turns: 0, path: `${DOCUMENTS}/GAIA` };
            },
            getWhatsNew: async () => ({ due: false, version: '', releases: null, earlier: 0, releases_url: '' }),
            markWhatsNewShown: async () => ({ shown: true }),

            getActiveModel: async () => this.active(),
            selectModel: async (id) => this.pickModel(id),
            listProviderModels: async (provider) => ({ provider, models: provider === 'local' ? this.modelRows() : [] }),
            listProviderSummaries: async () => ({
                providers: [
                    { id: 'local', name: 'Local', remote: false, privacy_notice: '', configured: true, blocked: false },
                    { id: 'fireworks', name: 'Fireworks AI', remote: true, privacy_notice: '', configured: false, blocked: false },
                ],
                lemonade_error: null,
            }),
            getCloudPrices: async (provider) => ({ provider, models: [], source: null, note: null }),
            getRunModes: async () => this.runModes(),
            selectRunMode: async () => this.runModes(),
            updateRunMode: async (_mode, chat) => {
                this.pickModel(chat);
                return this.runModes();
            },
            resetRunMode: async () => {
                this.pickModel(BIG);
                return this.runModes();
            },
            getContextCap: async () => this.contextCap(),
            setContextCap: async (tokens) => {
                this.cap = tokens;
                return this.contextCap();
            },
            getContextChoice: async (id) => this.contextChoice(id),
            setContextChoice: async (id, size) => {
                this.windows.set(id, size);
                return this.contextChoice(id);
            },
            getThinkingChoice: async (id) => ({ model: id, display_name: id, chosen: null, options: [] }),
            getLocalModelStatus: async () => {
                const { model: name, display_name } = this.active();
                return {
                    state: 'loaded', active_model: name, active_display_name: display_name ?? null, active_remote: false, model: name, display_name: display_name ?? null,
                    placement: { backend: 'vulkan', device: 'gpu', label: 'GPU (Vulkan)', source: 'reported', warning: null }, ctx_size: 131072,
                    memory: { source: 'gpu', total_gb: 96, free_gb: 54, model_gb: this.named(this.chat).size_gb ?? null }, memory_error: null, error: null, base_url: SERVER_URL,
                    owner: 'gaia', busy: false, restarting: false, restart_error: null,
                };
            },
            getWarmUp: async () => ({ state: 'ready' }),
            requestWarmUp: async () => ({ state: 'ready' }),
            getTunnelStatus: async () => ({ active: false, url: null, token: null, startedAt: null, error: null }),
            getModelNeed: async (job) => ({ job, needed: false, model: null, disk_free_gb: null }),
            getGpuMemory: async () => ({ applies: false, show_in_setup: false, hidden_reason: null, os: 'windows', method: 'unsupported', method_reason: '' }),
            getSetupPlan: async () => this.plan(),
            getSetupStatus: async () => ({ state: 'idle' }),
            getPreflight: async () => ({
                os: 'Windows 11', detected_platform: null, ram_gb: 128, disk_free_gb: 512, npu_detected: true, gpu_name: STATUS.gpu_name, gpu_vram_gb: 96, lemonade_running: true,
                tier: 'full', recommended_profile: 'chat', recommended_model: BIG, required_disk_gb: 0, required_memory_gb: 0, compatible: true, blockers: [], warnings: [],
            }),
            getModelServer: async () => ({
                reachable: true, owner: 'gaia', base_url: SERVER_URL,
                chat_model: { name: this.chat, backend: 'vulkan', device: 'gpu', recipe: 'llamacpp', ctx_size: 131072, model_type: 'llm' },
                embedding_model: { name: EMBEDDER, backend: 'vulkan', device: 'gpu', recipe: 'llamacpp', ctx_size: 2048, model_type: 'embedding' },
                loaded_models: [], available_backends: [{ name: 'vulkan', state: 'installed', tested: true }], preferred_backend: 'vulkan', default_backend: 'vulkan',
            }),
            getLemonadeTarget: async () => ({
                mode: 'gaia', saved_mode: 'gaia', source: 'gaia', base_url: null, saved_base_url: null, api_key_stored: false, gaia_installed: true, offer: false, what_gaia_does: '',
            }),
            detectLemonade: async () => ({ found: null, unchecked: [] }),
            getMcpStatus: async () => ({ servers: [] }),

            getSpending: async () => this.spending(),
            setSpendingLimit: async (limit) => {
                this.spendingLimit = limit;
                return this.spending();
            },
            allowSpendingThisMonth: async () => this.spending(),
            getUsage: async (days) => this.usage(days),
            clearUsage: async () => ({ cleared: 0 }),
            getChatSpending: async (_id, since) => ({
                paid: false, model: null, chat: { usd: 0, answers: 0, unpriced_answers: 0, items: [] }, today: { usd: 0, answers: 0, unpriced_answers: 0, chats: 0, since }, price_source: '',
            }),

            getImageSettings: async () => this.images,
            updateImageSettings: async (change) => (this.images = { ...this.images, ...change }),
            getSpeechSettings: async () => this.speech,
            updateSpeechSettings: async (change) => (this.speech = { ...this.speech, ...change }),
            getVoiceSettings: async () => this.voice,
            updateVoiceSettings: async (change) => {
                // Null leaves a setting as it is, as on the PC.
                this.voice = { ...this.voice, ...(Object.fromEntries(Object.entries(change).filter(([, v]) => v !== null)) as Partial<VoiceSettings>) };
                return this.voice;
            },
            getMemoryEmbedder: async () => ({
                device: 'gpu', chosen: false, default_device: 'gpu',
                options: [{ device: 'gpu', model: EMBEDDER, display_name: 'Nomic Embed Text v2', proven: true, present: true, available: true, reason: null, downloaded: true }],
            }),

            listConnectors: async () => ({ connectors: CONNECTORS }),
            listConnectorGrants: async () => ({ grants: {} }),
            listConnectorActivations: async () => ({ activations: {} }),
            listAgentMcps: async () => ({ agent_mcps: [] }),
            listAgents: async () => ({ agents: [{ id: FLAGSHIP_AGENT_ID, name: 'GAIA', description: '', source: 'builtin', conversation_starters: [], models: [] }] }),
            listSkills: async () => ({
                skills: this.skills.map((name) => ({ name, description: '', version: '1.0', tier: null, tools: [], path: `skills/${name}`, source: 'agent-bundled' })),
                invalid: {},
            }),
            removeSkill: async (name) => {
                this.skills = this.skills.filter((s) => s !== name);
                return { removed: name };
            },
            listFeaturedSkillLibraries: async () => ({ libraries: [] }),
            listAutomations: async () => ({ automations: [] }),
            getDiscordStatus: async () => ({
                connected: false, paired: false, running: false, state: 'stopped', detail: '', bot_name: '', owner_name: '', autostart: false, always_allowed: [], model: '',
                portal_url: '', bot_page_url: '', invite_url: '', bot_profile_url: '', pairing_code: '', pairing_expires_at: 0, discord_installed: false, should_offer_setup: false,
            }),
            getLogSources: async () => ({ sources: [] }),
            getResourceUsage: async () => ({
                interval_ms: 5000, ready: true, cpu: { percent: 6, ghz: null, history: [] },
                memory: { used_bytes: (128 - GIB_FREE) * GB, total_bytes: 128 * GB, percent: Math.round(((128 - GIB_FREE) / 128) * 100), history: [] },
                devices: [{ id: 'gpu0', name: STATUS.gpu_name!, kind: 'gpu', percent: 0, memory_used_bytes: 42 * GB, history: [] }], networks: [],
            }),

            getEnvironment: async (id) => this.environment(id),
            addEnvironmentFolder: async (id, path) => {
                const { folders } = this.environment(id);
                if (folders.some((f) => f.path === path)) return this.environment(id);
                return this.setEnvironment(id, { folders: [...folders, { path, name: null, kind: 'folder', source: 'added', removable: true }] });
            },
            removeEnvironmentFolder: async (id, path) => this.setEnvironment(id, { folders: this.environment(id).folders.filter((f) => f.path !== path) }),
            setInternet: async (id, internet) => this.setEnvironment(id, { internet }),
            getCapabilities: async (id) => ({ session_id: id, agent_type: FLAGSHIP_AGENT_ID, tools: [], skills: [], program: 'gaiacpp' }),
            getOutputs: async (id) => ({ session_id: id, items: [] }),
            getContextUsage: async () => ({ available: false, reason: '' }),
            getChatPerformance: async () => ({
                latest_message_id: null, turns: [],
                totals: { turns: 0, wall_seconds: null, model_seconds: null, gaia_seconds: null, tokens_in: null, tokens_cached: null, tokens_out: null, tool_calls: null, loads: 0, load_seconds: null, usd: null, unpriced_turns: 0 },
                now: { model: this.chat, provider: 'local', loaded: true, device: 'gpu', backend: 'vulkan', ctx_size: 131072, weights_gb: null, kv_cache_gb: null, free_gb: null, error: null },
            }),
            listTurnChanges: async () => ({ turns: [] }),
            getSessionChanges: async () => ({ files: [], totals: { files: 0, additions: 0, deletions: 0, uncounted: 0 }, turns: 0, pending: false, untracked: [], incomplete: false }),
            getSessionGit: async () => ({ available: false, repos: [] }),
        } satisfies Partial<GaiaClient>;
        return answers;
    }
}
