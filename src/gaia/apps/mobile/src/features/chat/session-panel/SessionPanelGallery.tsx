// Copyright(C) 2026 Advanced Micro Devices, Inc. All rights reserved.
// SPDX-License-Identifier: MIT

import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { useEffect, useMemo, useState } from 'react';

import type { ContextChoice, ContextFit, BrowseResponse, DocumentListResponse, Schedule, SystemStatus, ChatPerformance, ContextUsage, LocalModelStatus, Message, OutputItem, ProviderModel, Session, SessionChanges, SessionEnvironment, SessionGit } from '@/api/client.types';
import { createFakeClient, TWO_AGENTS } from '@/api/fake';
import { GaiaApiError } from '@/api/errors';
import { GaiaClientProvider } from '@/data';
import { ChatChangesReview } from '@/features/chat/changes/ChatChangesReview';
import { FIXTURES } from '@/features/chat/messages/__fixtures__/messages';
import { MessageListView } from '@/features/chat/messages/MessageList';
import { Screen } from '@/ui';
import { IDLE_TURN, writeTurn } from '@/state/chatStreams';
import { tEn } from '@webui/i18n/translator';
import type { AgentStep, TurnPerformance, TurnSummary } from '@webui/types';

import { useSessionPanelStore } from './panelStore';
import { SessionPanel } from './SessionPanel';

/** Developer gallery: the session panel open over a chat, with Skills and Agent info in each state. */
export type SessionPanelGalleryState =
    | 'loaded'
    | 'runsOnCpp'
    | 'runsOnPy'
    | 'empty'
    | 'error'
    | 'notRunning'
    | 'ctxMeasuring'
    | 'ctxNormal'
    | 'ctxEstimated'
    | 'ctxFilling'
    | 'ctxChat'
    | 'ctxNoTurn'
    | 'ctxAgentOld'
    | 'ctxMeasureFailed'
    | 'ctxSizePicker'
    | 'ctxSizeWarn'
    | 'ctxSizeWarnNoSummaries'
    | 'ctxSizeReloading'
    | 'envFolders'
    | 'envRemove'
    | 'envOffline'
    | 'envFullWaiting'
    | 'envFull'
    | 'envEmpty'
    | 'envWorkspace'
    | 'envWorkspaceSandboxed'
    | 'chgList'
    | 'chgConfirm'
    | 'chgConflict'
    | 'chgPartial'
    | 'chgOutside'
    | 'chgGit'
    | 'chgGitPr'
    | 'chgGitUnchecked'
    | 'chgPending'
    | 'chgError'
    | 'chgReview'
    | 'chgOriginals'
    | 'ansFull'
    | 'ansPending'
    | 'ansNoLive'
    | 'ansLocal'
    | 'ansError'
    | 'outItems'
    | 'outEmpty'
    | 'envPick'
    | 'envPickRefused'
    | 'sp34'
    | 'sp34Plain'
    | 'sp34Session';

const CONTEXT_STATES: readonly SessionPanelGalleryState[] = ['ctxMeasuring', 'ctxNormal', 'ctxEstimated', 'ctxFilling', 'ctxChat', 'ctxNoTurn', 'ctxAgentOld', 'ctxMeasureFailed', 'ctxSizePicker', 'ctxSizeWarn', 'ctxSizeWarnNoSummaries', 'ctxSizeReloading'];

const ENV_STATES: readonly SessionPanelGalleryState[] = ['envFolders', 'envRemove', 'envOffline', 'envFullWaiting', 'envFull', 'envEmpty', 'envWorkspace', 'envWorkspaceSandboxed', 'envPick', 'envPickRefused'];

const CHANGES_STATES: readonly SessionPanelGalleryState[] = ['chgList', 'chgConfirm', 'chgConflict', 'chgPartial', 'chgOutside', 'chgGit', 'chgGitPr', 'chgGitUnchecked', 'chgPending', 'chgError', 'chgReview', 'chgOriginals'];

const DIFF = '@@ -1,3 +1,3 @@\n # Q3 summary\n-Revenue was flat.\n+Revenue grew 4%.\n Costs held steady.\n';
const CHANGE = (path: string, change: 'edited' | 'created' | 'deleted', additions: number | null, deletions: number | null, turns = 1): SessionChanges['files'][number] => ({
    path,
    change,
    unified: additions === null ? '' : DIFF,
    binary: additions === null,
    too_large: false,
    truncated: false,
    additions,
    deletions,
    before_size: 120,
    after_size: 140,
    message_ids: Array.from({ length: turns }, (_, i) => i + 1),
    changed_since: null,
});

const CHANGES: SessionChanges = {
    files: [
        CHANGE('/Users/Shared/GAIA demo/Documents/Quarterly reports/q3-summary.md', 'edited', 12, 4, 2),
        CHANGE('/Users/Shared/GAIA demo/Documents/Quarterly reports/forecast.csv', 'created', 40, 0),
        CHANGE('/Users/Shared/GAIA demo/Documents/Quarterly reports/old-draft.txt', 'deleted', 0, 18),
        CHANGE('/Users/Shared/GAIA demo/Documents/Quarterly reports/chart.png', 'created', null, null),
    ],
    totals: { files: 4, additions: 52, deletions: 22, uncounted: 1 },
    turns: 3,
    pending: false,
    untracked: [],
    incomplete: false,
};

/** Scene chgOriginals: two of the chat's files also changed while GAIA worked; Undo all says where the other versions went. */
const CHANGES_WITH_ORIGINALS: SessionChanges = {
    ...CHANGES,
    files: CHANGES.files
        .map((file) => ({ ...file, path: file.path.replace('/Users/Shared', '[a home folder]') }))
        .map((file, i) => (i === 0 ? { ...file, turn_start: 'restore' as const } : i === 1 ? { ...file, turn_start: 'remove' as const } : file)),
};
const KEPT_COPIES = ['q3-summary.md', 'forecast.csv'].map((name) => `[GAIA's folder]/snapshots/quarterly-reports/turn-3/kept/${name}`);

/** Scene chgPartial: the PC stopped part-way through Undo all. */
const PARTIAL_UNDO = (paths: string[]) => {
    const body = { status: 'undo_partial', message: 'Undo failed: a file is in use. Putting the files back also failed.', put_back: 1, total: paths.length, not_changed: paths.slice(1) };
    return new GaiaApiError(409, body.message, undefined, undefined, body);
};

// The PC's own wording for a refused undo (RestoreConflict in file_snapshots.py).
const UNDO_CONFLICT = '1 file(s) changed after turn 2: q3-summary.md. Undoing it would overwrite those changes. Nothing was restored.';

const GIT: SessionGit = {
    available: true,
    repos: [
        {
            root: '/Users/Shared/GAIA demo/Documents/Quarterly reports',
            branch: 'main',
            remote: 'origin',
            default_branch: 'main',
            gh: true,
            files: CHANGES.files.map((f) => f.path),
            uncommitted: CHANGES.files.slice(0, 3).map((f) => f.path),
            ignored: [],
            draft: { title: 'Update the Q3 summary and add a forecast', body: 'Revenue grew 4%.' },
            pr_blocked: 'You are on the default branch (main). Switch to a feature branch first.',
        },
    ],
};

/** Scene chgGitUnchecked: the repo's own git config stopped GAIA reading its status. */
const GIT_UNCHECKED: SessionGit = { ...GIT, repos: [{ ...GIT.repos[0]!, uncommitted: [], status_unchecked: "This repository's git settings name programs that `git status` would run, so GAIA didn't check which of these files are committed." }] };
const GIT_PR: SessionGit = { ...GIT, repos: [{ ...GIT.repos[0]!, branch: 'q3-summary', pr_blocked: null }] };

const WAITING_PERMISSION = { type: 'permission_request', confirm_id: 'p1', tool: 'write_file', args: { file_path: '/Users/Shared/gaia-demo/notes.txt', content: 'hello' }, timeout_seconds: 600 };

const ANSWER_STATES: readonly SessionPanelGalleryState[] = ['ansFull', 'ansPending', 'ansNoLive', 'ansLocal', 'ansError'];

const OUTPUT_STATES: readonly SessionPanelGalleryState[] = ['outItems', 'outEmpty'];

const SUMMARY: TurnSummary = {
    cost: { kind: 'estimate', usd: 0.0016 },
    model: { name: 'claude-sonnet-4-5', provider: 'claude', provider_name: 'Claude', remote: true },
    pages: [
        { kind: 'page', title: 'Mount Rainier weather forecast', url: 'https://www.weather.gov/rainier' },
        { kind: 'search_result', title: null, url: 'https://www.nps.gov/mora/planyourvisit/conditions.htm' },
    ],
    documents: [
        { name: 'trail-guide.pdf', path: '/Users/Shared/GAIA demo/Documents/trail-guide.pdf', pages: [5, 6, 8], passages: 6 },
        { name: 'notes.md', path: '/Users/Shared/GAIA demo/Documents/notes.md', passages: 1 },
    ],
    files: [
        { name: 'packing-list.md', path: '/Users/Shared/GAIA demo/Documents/packing-list.md', mtime: 100, openable: true },
        { name: 'old-plan.md', path: '/Users/Shared/GAIA demo/Documents/old-plan.md', mtime: 100, openable: true },
    ],
    sites: ['weather.gov', 'nps.gov'],
    live_data: { attempted: 2, failed: 0 },
};

const LOCAL_LIST_ENTRY: ProviderModel = {
    id: 'Gemma-4-E4B-it-GGUF', display_name: 'Gemma 4 E4B', context_length: null, downloaded: true, labels: [], rank: null, note: null, evidence: null,
    available: true, custom: false, price: null, recipe: null, size_gb: 5.97, source_url: null,
};

const utc = (minutesAgo: number) => new Date(Date.now() - minutesAgo * 60_000).toISOString().slice(0, 19).replace('T', ' ');

const OUTPUT = (id: string, kind: OutputItem['kind'], name: string, minutesAgo: number, extra: Partial<OutputItem> = {}): OutputItem => ({
    id,
    kind,
    name,
    path: kind === 'file' || kind === 'export' || kind === 'image' ? `/Users/Shared/GAIA demo/Documents/${name}` : null,
    detail: null,
    message_id: 2,
    created_at: utc(minutesAgo),
    change: kind === 'file' ? 'created' : null,
    state: 'present',
    openable: true,
    revealable: true,
    ...extra,
});

const OUTPUTS: OutputItem[] = [
    OUTPUT('o1', 'file', 'packing-list.md', 2),
    OUTPUT('o2', 'image', 'summit-sketch.png', 14),
    OUTPUT('o3', 'file', 'itinerary.md', 95, { change: 'edited' }),
    OUTPUT('o4', 'document', 'trail-guide.pdf', 180),
    OUTPUT('o5', 'memory', 'Prefers early starts', 300),
    OUTPUT('o6', 'file', 'old-plan.md', 600, { state: 'gone', change: 'deleted' }),
    OUTPUT('o7', 'schedule', 'Weekly forecast check', 1500, { message_id: null }),
];

const withSummary = (m: Message, summary: TurnSummary): Message => ({ ...m, turn_summary: summary }) as Message;

const FOLDER = (path: string, source: SessionEnvironment['folders'][number]['source'], removable = true) =>
    ({ path, name: path.split('/').pop(), kind: 'folder' as const, source, removable });
const FILE = (path: string) => ({ path, name: path.split('/').pop(), kind: 'file' as const, source: 'document' as const, removable: true });

const ENVIRONMENT: SessionEnvironment = {
    session_id: 'dev',
    folders: [
        FOLDER('/Users/Shared/GAIA demo/Documents/Quarterly reports', 'added'),
        FOLDER('/Users/Shared/GAIA demo/.gaia/documents', 'gaia_documents', false),
        FOLDER('/Users/Shared/GAIA demo/.gaia/scratch/dev', 'scratch', false),
        FILE('/Users/Shared/GAIA demo/.gaia/documents/budget-2026.xlsx'),
        FILE('/Users/Shared/GAIA demo/.gaia/documents/board-notes.pdf'),
        FILE('/Users/Shared/GAIA demo/.gaia/documents/vendor-contract.pdf'),
        FILE('/Users/Shared/GAIA demo/.gaia/documents/roadmap.md'),
    ],
    removed: [],
    internet: true,
    enforced: true,
    internet_enforced: true,
};

const entry = (name: string, dir: string) => ({ name, path: `${dir}/${name}`, type: 'folder' as const, size: 0, extension: null, modified: '2026-11-10T09:00:00Z' });
const QUICK_LINKS = [
    { name: 'Home', path: '/Users/avery', icon: 'home' },
    { name: 'Documents', path: '/Users/Shared/GAIA demo/Documents', icon: 'documents' },
];
const BROWSE_FOLDERS: Record<string, BrowseResponse> = {
    '': {
        current_path: '/Users/Shared/GAIA demo/Documents',
        parent_path: '/Users/avery',
        entries: [entry('Quarterly reports', '/Users/Shared/GAIA demo/Documents'), entry('Tax 2025', '/Users/Shared/GAIA demo/Documents'), entry('.cache', '/Users/Shared/GAIA demo/Documents')],
        quick_links: QUICK_LINKS,
    },
    '/Users/avery': {
        current_path: '/Users/avery',
        parent_path: '/Users',
        entries: [entry('Documents', '/Users/avery'), entry('Downloads', '/Users/avery')],
        quick_links: QUICK_LINKS,
        folder_refusal: "That's your whole user folder. Pick a folder inside it.",
    },
};

const USAGE: ContextUsage = {
    window: 65536,
    reply_reserve: 4096,
    system: 9000,
    tools: 6200,
    documents: 3100,
    history: 8400,
    query: 120,
    used: 26820,
    history_budget: 40000,
    history_used: 8400,
    turns_in_view: 6,
    turns_hidden: 0,
    at_risk: [],
    at_risk_tokens: 0,
    tokenizer: { exact: true, model: 'Gemma-4-E4B-it-GGUF' },
    categories: [
        { key: 'system', label: 'System prompt', tokens: 9000 },
        { key: 'tools', label: 'Tools', tokens: 6200 },
        { key: 'documents', label: 'Documents', tokens: 3100 },
        { key: 'history', label: 'Conversation', tokens: 8400 },
        { key: 'query', label: 'Your message', tokens: 120 },
    ],
    tool_loading: { loaded: ['search_web', 'read_file'], on_demand: ['gmail_search', 'calendar_list', 'drive_find'] },
    model: 'Gemma-4-E4B-it-GGUF',
    model_window: 131072,
    context_state: { put_away: { results: 4, tokens: 5200 }, summarized: { turns: 12, tokens: 14800, summary_tokens: 900 } },
};

const FIT_MODEL = 'Gemma-4-E4B-it-GGUF';
const CTX_CHOICE: ContextChoice = {
    model: FIT_MODEL, display_name: 'Gemma 4 E4B', chosen: 131072, automatic: 65536, min: 4096, max_fit: 131072,
    options: [8192, 16384, 32768, 65536, 131072], loaded_ctx: 131072, memory_source: 'gpu', note: null,
};
const ctxFit = (available: boolean): ContextFit => ({
    model: FIT_MODEL, local: true, window: 131072, turns: 14, history_tokens: 56000, history_budget: 110000, overhead_measured: true,
    summaries: { available, blocker: available ? null : 'off' },
});

const TURN: TurnPerformance = {
    message_id: 9,
    created_at: '2026-11-14T10:00:00Z',
    model: 'Gemma-4-E4B-it-GGUF',
    time: { wall_seconds: 14.2, model_seconds: 9.8, gaia_seconds: 4.4, tool_seconds: 3.1, waiting_seconds: 0, own_seconds: 1.3 },
    first_token_seconds: 1.4,
    first_token_source: 'server',
    prefill_tokens_per_second: 812.4,
    prefill_source: 'client',
    generation_tokens_per_second: 31.6,
    generation_source: 'server',
    model_calls: 3,
    tokens_in: 26820,
    tokens_new: 4200,
    tokens_cached: 22620,
    tokens_out: 640,
    last_prompt_tokens: 27011,
    tool_calls: 2,
    tool_seconds_total: 3.1,
    tools: [{ name: 'search_web', seconds: 2.4 }, { name: null, seconds: 0.7 }],
    loads: [],
    cost: { kind: 'local', usd: null },
};

const PERFORMANCE: ChatPerformance = {
    latest_message_id: 9,
    turns: [TURN],
    totals: {
        turns: 7,
        wall_seconds: 96.4,
        model_seconds: 70.1,
        gaia_seconds: 26.3,
        tokens_in: 150400,
        tokens_cached: 121000,
        tokens_out: 4300,
        tool_calls: 11,
        loads: 1,
        load_seconds: 6.2,
        usd: 0,
        unpriced_turns: 0,
    },
    now: { model: 'Gemma-4-E4B-it-GGUF', provider: 'local', loaded: true, device: 'gpu', backend: 'vulkan', ctx_size: 65536, weights_gb: 5.4, kv_cache_gb: 1.3, free_gb: 18.2, error: null },
};

const SESSION = {
    id: 'dev',
    title: 'Quarterly reports',
    created_at: '2026-11-14T10:00:00Z',
    updated_at: '2026-11-14T10:00:00Z',
    model: 'Gemma-4-E4B-it-GGUF',
    system_prompt: null,
    message_count: 4,
    document_ids: [],
    agent_type: 'gaia',
    inference_remote: false,
} as Session;

const LOCAL_MODEL = {
    state: 'loaded',
    active_model: 'Gemma-4-E4B-it-GGUF',
    active_display_name: 'Gemma 4 E4B',
    active_remote: false,
    model: 'Gemma-4-E4B-it-GGUF',
    display_name: 'Gemma 4 E4B',
    placement: { device: 'gpu', backend: 'vulkan', label: 'GPU · Vulkan', source: 'reported', warning: null },
    ctx_size: 65536,
    memory: { source: 'gpu', total_gb: 32, free_gb: 18.2, model_gb: 5.4 },
    memory_error: null,
    error: null,
    base_url: null,
    owner: 'gaia',
    busy: false,
    restarting: false,
    restart_error: null,
} as LocalModelStatus;

const TOOLS = [
    {
        name: 'search_web',
        description: 'Search the web and return the top results.\nSecond line is not shown.',
        category: 'agent',
    },
    {
        name: 'read_file',
        description: 'Read a text file from the working folder.',
        category: 'file_io',
    },
    {
        name: 'gmail_search',
        description: 'Find mail in the connected Gmail account.',
        category: 'mcp',
    },
    { name: 'coding', description: 'Write and run code', category: 'skill' },
];

const SP34_STATES: readonly SessionPanelGalleryState[] = ['sp34', 'sp34Plain', 'sp34Session'];

const STEP = (id: number, extra: Partial<AgentStep>): AgentStep => ({ id, type: 'tool', label: 'Using tool', active: false, timestamp: id, ...extra }) as AgentStep;
const SHELL = (id: number, command: string, extra: Partial<AgentStep>) => STEP(id, { tool: 'run_shell_command', detail: `command: ${command}`, ...extra });

const SP34_STEPS: AgentStep[] = [
    {
        id: 1, type: 'plan', label: 'Created plan', timestamp: 0, currentStep: 2,
        planSteps: ['read_file', 'run_shell_command', 'write_file'],
        planNarrations: ['Read the permit', 'Run the scheduler tests', 'Write the summary'],
    } as AgentStep,
    STEP(2, { tool: 'read_file', success: true, result: 'ok' }),
    SHELL(3, 'npm test', { success: true, commandOutput: { command: 'npm test', stdout: 'ok', stderr: '', returnCode: 0 } }),
    SHELL(4, 'git status --short', { success: false, commandOutput: { command: 'git status --short', stdout: '', stderr: 'fatal', returnCode: 128 } }),
    SHELL(5, 'rm -rf build', { declined: true, success: false }),
    STEP(6, { tool: 'write_file', success: true, result: 'ok' }),
];

const SP34_DIR = '/Users/Shared/gaia-demo';
const SP34_SESSION = { ...SESSION, title: 'Rainier weather and Aug 28 action items', created_at: '2026-11-24T09:12:00Z', agent_type: 'gaia' } as Session;
const SP34_DOC = (name: string, chunks: number) =>
    ({ id: name, filename: name, filepath: `${SP34_DIR}/trail-notes/${name}`, file_size: 1200, chunk_count: chunks, indexed_at: '2026-11-24T09:00:00Z', last_accessed_at: null, sessions_using: 1, indexing_status: 'complete' }) as DocumentListResponse['documents'][number];
const SP34_ENV: SessionEnvironment = {
    ...ENVIRONMENT,
    folders: [
        FOLDER(`${SP34_DIR}/trail-notes`, 'added'),
        FILE(`${SP34_DIR}/trail-notes/permit-2026.pdf`),
        FILE(`${SP34_DIR}/trail-notes/volunteer-schedule.xlsx`),
    ],
};
const SP34_SCHEDULE = {
    id: 'sch-1', name: 'Morning brief', interval_seconds: 86400, prompt: 'Summarize my inbox.', status: 'active', created_at: null,
    last_run_at: null, next_run_at: new Date(Date.now() + 17 * 3_600_000).toISOString(), last_result: null, run_count: 9, error_count: 0,
    session_id: 'dev', schedule_config: null, description: 'Every day',
    description_parts: { kind: 'daily', count: null, unit: null, days: null, time: null, start_hour: null, end_hour: null },
    last_error: null,
} as Schedule;
const SP34_STATUS = { lemonade_running: true, lemonade_version: '10.8.1', version: '0.26.0' } as unknown as SystemStatus;

export function SessionPanelGallery({ state }: { state: SessionPanelGalleryState }) {
    const [queryClient] = useState(() => new QueryClient({ defaultOptions: { queries: { retry: false } } }));
    const [panelOpen, setPanelOpen] = useState(true);
    const client = useMemo(() => {
        const ctx = CONTEXT_STATES.includes(state);
        const env = ENV_STATES.includes(state);
        const chg = CHANGES_STATES.includes(state);
        const sp34 = SP34_STATES.includes(state);
        const rich = sp34 && state !== 'sp34Plain';
        const seeded = env || chg || state === 'loaded' || state === 'runsOnCpp' || state === 'runsOnPy' || sp34;
        const environment: SessionEnvironment =
            sp34
              ? rich ? SP34_ENV : { ...ENVIRONMENT, folders: ENVIRONMENT.folders.slice(0, 1) }
              : state === 'envOffline'
                ? { ...ENVIRONMENT, folders: ENVIRONMENT.folders.slice(0, 2), internet: false, removed: ['/Users/Shared/GAIA demo/Downloads/old-drafts'] }
                : state === 'envEmpty'
                  ? { ...ENVIRONMENT, folders: [], internet: false }
                  : state === 'envFull'
                    ? { ...ENVIRONMENT, folders: ENVIRONMENT.folders.slice(1, 2) }
                    : ENVIRONMENT;
        const answerState = ANSWER_STATES.includes(state);
        const summary: TurnSummary =
            state === 'ansLocal'
                ? { cost: { kind: 'local' }, model: { name: 'Gemma-4-E4B-it-GGUF', provider: 'local', provider_name: 'Local', remote: false } }
                : state === 'ansNoLive'
                ? { ...SUMMARY, live_data: { attempted: 2, failed: 2 }, pages: [], sites: [] }
                : state === 'ansError'
                  ? { cost: { kind: 'unreported' }, error: 'the PC ran out of memory' }
                  : SUMMARY;
        const reply = FIXTURES.short.messages[1]!;
        const base = createFakeClient({
            messages: { dev: rich ? [FIXTURES.short.messages[0]!, { ...reply, agentSteps: SP34_STEPS } as Message] : [FIXTURES.short.messages[0]!, sp34 ? reply : withSummary(reply, summary)] },
            schedules: rich ? [SP34_SCHEDULE] : undefined,
            documents: rich ? { documents: [SP34_DOC('permit-2026.pdf', 42), SP34_DOC('volunteer-schedule.xlsx', 18)], total: 2, total_chunks: 60, total_size_bytes: 2400 } : undefined,
            status: sp34 ? SP34_STATUS : undefined,
            outputs: state === 'outItems' ? { dev: { session_id: 'dev', items: OUTPUTS } } : undefined,
            fileStatus: answerState ? { '/Users/Shared/GAIA demo/Documents/packing-list.md': { path: '/Users/Shared/GAIA demo/Documents/packing-list.md', exists: true, mtime: 200 }, '/Users/Shared/GAIA demo/Documents/old-plan.md': { path: '/Users/Shared/GAIA demo/Documents/old-plan.md', exists: false } } : undefined,
            sessions: seeded || ctx ? [sp34 ? SP34_SESSION : SESSION] : undefined,
            sessionChanges: chg && state !== 'chgError' ? { dev: state === 'chgOriginals' ? CHANGES_WITH_ORIGINALS : { ...CHANGES, pending: state === 'chgPending' } } : undefined,
            sessionGit: state === 'chgGitPr' ? { dev: GIT_PR } : state === 'chgGitUnchecked' ? { dev: GIT_UNCHECKED } : state === 'chgGit' || state === 'chgConfirm' || state === 'envFolders' ? { dev: GIT } : undefined,
            undoConflict: state === 'chgPartial' ? PARTIAL_UNDO(CHANGES.files.map((f) => f.path)) : state === 'chgConflict' ? new GaiaApiError(409, UNDO_CONFLICT, undefined, undefined, { status: 'conflict', conflicts: [{ path: CHANGES.files[0]!.path }] }) : state === 'chgOutside' ? new GaiaApiError(403, 'undo_outside_folders', undefined, undefined, { status: 'undo_outside_folders' }) : undefined,
            environments: seeded || ctx ? { dev: environment } : undefined,
            fileFolders: env ? (state === 'envPickRefused' ? { ...BROWSE_FOLDERS, '': BROWSE_FOLDERS['/Users/avery']! } : BROWSE_FOLDERS) : undefined,
            permissions: state === 'envOffline' || state === 'envFullWaiting' ? { dev: 'full_access' } : state.startsWith('envWorkspace') ? { dev: 'workspace' } : undefined,
            workspaceFolders: state.startsWith('envWorkspace') ? { dev: [ENVIRONMENT.folders[0]!.path] } : undefined,
            commandsAsk: state === 'envWorkspace' ? 'not_installed' : undefined,
            providerModels: state === 'ansLocal' ? { local: { provider: 'local', models: [LOCAL_LIST_ENTRY] } } : undefined,
            activeModel: seeded ? { provider: 'local', model: 'Gemma-4-E4B-it-GGUF', display_name: 'Gemma 4 E4B', label: null, remote: false, is_default: true, downloaded: true } : undefined,
            localModel: seeded || ctx ? LOCAL_MODEL : undefined,
            tunnel: seeded ? { active: false, url: null, token: null, startedAt: null, error: null } : undefined,
            contextUsage: ctx
                ? {
                      available: true,
                      ...USAGE,
                      ...(state === 'ctxEstimated' ? { tokenizer: { exact: false, reason: 'the model is not loaded, so a shared tokenizer counted each part.' } } : {}),
                      ...(state === 'ctxFilling' ? { used: 61200, at_risk: ['What did the budget say last quarter?', 'Summarize the contract'], at_risk_tokens: 4100 } : {}),
                  }
                : undefined,
            contexts: ctx ? { [FIT_MODEL]: CTX_CHOICE } : undefined,
            contextFit: ctx ? ctxFit(state !== 'ctxSizeWarnNoSummaries') : undefined,
            compacted: { ctx_size: 65536, history_budget: 55000, turns_folded: 8, tokens_before: 56000, tokens_after: 29000, summary_tokens: 1200, fits: true },
            chatPerformance: state === 'ctxNoTurn' ? { ...PERFORMANCE, latest_message_id: null, turns: [] } : ctx ? PERFORMANCE : undefined,
            agentPrograms: state.startsWith('runsOn') ? TWO_AGENTS : undefined,
            capabilities:
                state === 'loaded' || state === 'runsOnCpp' || state === 'runsOnPy'
                    ? {
                          dev: {
                              session_id: 'dev',
                              agent_type: 'gaia',
                              ...(state === 'runsOnCpp' ? { program: 'gaiacpp' as const } : state === 'runsOnPy' ? { program: 'gaiapy' as const } : {}),
                              tools: TOOLS,
                              skills: [
                                  { name: 'coding', how: 'model' },
                                  { name: 'file-ops', how: 'auto' },
                                  { name: 'memory', how: 'always' },
                              ],
                          },
                      }
                    : state === 'empty'
                      ? {
                            dev: {
                                session_id: 'dev',
                                agent_type: 'gaia',
                                tools: [],
                                skills: [],
                            },
                        }
                      : undefined,
        });
        if (state === 'ctxAgentOld') {
            base.getContextUsage = async () => ({
                available: false,
                reason: tEn('ctx.reason.agent_too_old'),
                reason_code: 'agent_too_old',
            });
        }
        if (state === 'ctxMeasureFailed') {
            base.getContextUsage = async () => ({
                available: false,
                reason: tEn('ctx.reason.measurement_failed', { detail: 'the tokenizer is not loaded' }),
                reason_code: 'measurement_failed',
                reason_detail: 'the tokenizer is not loaded',
            });
        }
        if (state === 'ctxMeasuring') {
            base.getContextUsage = () => new Promise(() => undefined);
            base.getChatPerformance = () => new Promise(() => undefined);
        }
        if (state === 'chgOriginals') {
            const undoAll = base.undoAllChanges;
            base.undoAllChanges = async (...args) => ({ ...(await undoAll(...args)), kept_copies: KEPT_COPIES });
        }
        if (state === 'chgError') {
            base.getSessionChanges = async () => {
                throw new GaiaApiError(500, 'The PC could not read its saved copies');
            };
        }
        if (state === 'error') {
            base.getCapabilities = async () => {
                throw new GaiaApiError(500, 'The agent stopped responding');
            };
        }
        return base;
    }, [state]);
    useEffect(() => {
        const store = useSessionPanelStore.getState();
        const ctx = CONTEXT_STATES.includes(state);
        const env = ENV_STATES.includes(state);
        const chg = CHANGES_STATES.includes(state);
        const ans = ANSWER_STATES.includes(state);
        const out = OUTPUT_STATES.includes(state);
        const sp = SP34_STATES.includes(state);
        store.setSection('answer', ans);
        store.setSection('outputs', out);
        store.setSection('changes', chg);
        store.setSection('skills', !ctx && !env && !chg && !ans && !out && !sp);
        store.setSection('tools', !ctx && !env && !chg && !ans && !out && !sp);
        store.setSection('session', state === 'sp34Session');
        for (const id of ['plan', 'schedule', 'commands', 'documents'] as const) store.setSection(id, true);
        store.setChangesSeed(
            state === 'chgConfirm' || state === 'chgOutside' || state === 'chgPartial'
                ? { phase: 'confirm' }
                : state === 'chgConflict'
                  ? { phase: 'conflict', detail: UNDO_CONFLICT, files: [CHANGES.files[0]!.path] }
                  : null,
        );
        writeTurn(
            'dev',
            state === 'ansPending'
                ? { ...IDLE_TURN, status: 'streaming' }
                : state === 'envFullWaiting'
                  ? { ...IDLE_TURN, status: 'streaming', pendingPermission: WAITING_PERMISSION as typeof IDLE_TURN.pendingPermission }
                  : null,
        );
        store.setSection('context', ctx);
        store.setBodyHeight(0);
        store.setContextSeed(state === 'ctxSizeWarn' || state === 'ctxSizeWarnNoSummaries' ? { phase: 'warn', size: 65536 } : state === 'ctxSizeReloading' ? { phase: 'reloading', size: 32768 } : null);
        store.setEnvPicking(state === 'envPick' || state === 'envPickRefused');
        store.setEnvConfirm(state === 'envRemove' ? { kind: 'remove', path: ENVIRONMENT.folders[0]!.path } : state === 'envFull' ? { kind: 'full' } : null);
        store.setContextScope(state === 'ctxChat' ? 'chat' : 'turn');
        return () => {
            writeTurn('dev', null);
            store.setContextSeed(null);
        };
    }, [state]);
    // The body reports its height once the sheet is open and laid out; a reveal asked for earlier is lost on Android.
    const laidOut = useSessionPanelStore((s) => s.bodyHeight > 0);
    useEffect(() => {
        if (laidOut && CONTEXT_STATES.includes(state)) useSessionPanelStore.getState().reveal('context');
    }, [state, laidOut]);
    return (
        <>
            <QueryClientProvider client={queryClient}>
                <GaiaClientProvider client={client}>
                    <Screen>
                        <MessageListView messages={FIXTURES.short.messages} />
                    </Screen>
                    {state === 'chgReview' ? <ChatChangesReview changes={CHANGES} onClose={() => undefined} /> : null}
                </GaiaClientProvider>
            </QueryClientProvider>
            <SessionPanel
                sessionId="dev"
                open={panelOpen && state !== 'chgReview'}
                onClose={() => setPanelOpen(false)}
                wrap={(body) => (
                    <QueryClientProvider client={queryClient}>
                        <GaiaClientProvider client={client}>{body}</GaiaClientProvider>
                    </QueryClientProvider>
                )}
            />
        </>
    );
}

export const SessionPanelGalleryData = {
    performance: PERFORMANCE,
    usage: USAGE,
    environment: ENVIRONMENT,
    contexts: { [FIT_MODEL]: CTX_CHOICE },
    contextFit: ctxFit(true),
    capabilities: {
        session_id: 'dev',
        agent_type: 'gaia',
        tools: TOOLS,
        skills: [
            { name: 'coding', how: 'model' as const },
            { name: 'file-ops', how: 'auto' as const },
        ],
    },
    documents: { documents: [SP34_DOC('permit-2026.pdf', 42), SP34_DOC('volunteer-schedule.xlsx', 18)], total: 2, total_chunks: 60, total_size_bytes: 2400 } as DocumentListResponse,
};

/** The panel-from-meter scene's own numbers: every part, the footnote and the history hint agree with the meter's used total. */
const METER_PARTS = { documents: 9860, history: 22000 };
const METER_USED = USAGE.system + USAGE.tools + METER_PARTS.documents + METER_PARTS.history + USAGE.query;
const METER_USAGE: ContextUsage = {
    ...USAGE,
    ...METER_PARTS,
    used: METER_USED,
    history_used: METER_PARTS.history,
    categories: USAGE.categories?.map((c) => (c.key in METER_PARTS ? { ...c, tokens: METER_PARTS[c.key as keyof typeof METER_PARTS] } : c)),
};
export const MeterSceneData = {
    usage: METER_USAGE,
    contextFit: { ...ctxFit(true), history_tokens: METER_PARTS.history + USAGE.query },
    performance: { ...PERFORMANCE, turns: PERFORMANCE.turns.map((t) => ({ ...t, last_prompt_tokens: METER_USED })) },
};
