// Copyright(C) 2026 Advanced Micro Devices, Inc. All rights reserved.
// SPDX-License-Identifier: MIT

import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { useEffect, useMemo } from 'react';

import type { StartScreen, SystemStatus } from '@webui/types';
import type { ActiveModel, AgentPrograms, DefaultPermissionMode, Settings } from '@/api/client.types';
import { PC_ONLY_REFUSAL } from '@/api/constants';
import { GaiaApiError, GaiaNetworkError } from '@/api/errors';
import { createFakeClient, harnessIn, ONE_AGENT, TWO_AGENTS, withAgent } from '@/api/fake';
import { GaiaClientProvider } from '@/data';
import { FAILED_RESTORE } from '@/features/model/devScenes';
import { useNextChatFolder } from '@/features/composer';
import { useResearchStore } from '@/state/research';
import { useNextChatDocs } from '@/features/documents';
import { useT } from '@/i18n/useT';
import { useWaitingScene } from '@/features/composer/queueScenes';
import { FAILED_FILES } from '@/features/composer/uploadScenes';
import { SheetScope, UIProvider } from '@/ui';

import { NewChatScreen } from './NewChatScreen';

/**
 * Developer scenes (`/dev/composer?state=`) for the new-chat screen.
 * `new-chat-setup-failed` (NC-03), `new-chat-library` (NC-08: two documents attached, the rest of the library offered),
 * `new-chat-warmup` (NC-09), `new-chat-send-error` (NC-10: the chat can't be made, so both waiting messages stay as Not sent),
 * `new-chat-assistant` (NC-13: `#tap=new-chat-details` opens Details for the reason; Try again asks again).
 * DOC-23 `new-chat-doc-brief`: the library has documents and the PC offers the "Ask about your documents" card (`document-brief-card`).
 * APP-20 `create-failed`: a draft in the box and a PC that can't be reached; `#tap=composer-send` shows the failure notice.
 * APP-21 `skill-prompt`: a skill's Try it prompt arriving under an unsent draft, as the Skills screen sends it.
 * NC-07, the new chat's folder, as the desktop's: GAIA's own folder or a project folder, fixed (`new-chat-folder-own-fixed`,
 * `new-chat-folder-project-fixed`) or with Add a folder (`new-chat-folder-own-add`, `new-chat-folder-project-add`);
 * `new-chat-folder-picker` (the picker open, folders only), `new-chat-folder-picked` (the picked folder, its path and a clear),
 * `new-chat-folder-refused` (the PC refused a credentials folder as the chat was made, coded `device_folder_withheld`),
 * `new-chat-folder-outside-home` (the same for a folder outside the PC's home folder, `device_folder_outside_home`).
 * `new-chat-internet-off`: the Internet chip turned off, as it is before a message that must stay offline.
 * NC-16, the starter row: `new-chat-starters` (two of this PC's tasks, then one example) and `new-chat-starters-none` (three examples).
 * `new-chat-one-agent`: a PC with one agent, so the box has no agent chip; `new-chat-agent-fast`: an older PC on Fast and light, with it.
 * NC-15, the PC's one agent can't start, in place of NC-13: `new-chat-agent-missing` (Download it again; `#tap=composer-send` keeps
 * the text and says so), `new-chat-agent-invalid` (it failed its check),
 * `new-chat-agent-cant-download` (this release has none to download: the reason, and Try again), `new-chat-agent-downloading`
 * (a download the PC started, followed), `new-chat-agent-pc-only` (the PC keeps the way out to itself: Check again).
 * `new-chat-agent-fallback`: on an older PC gaiacpp isn't there but Full-featured is, so the chat uses it and a line above the composer says so.
 * `new-chat-agent-fallback-download`: the same, and gaiacpp can be downloaded, so the line offers Download beside Use Full-featured.
 * NC-15 `new-chat-agent-ready`: the same, with a draft in the box and a download that finishes; `#tap=agent-fallback-download` shows "{name} is ready.", then `#tap=composer-send` starts the chat.
 * The PC's "New chats start in": `new-chat-mode-ask`, `new-chat-mode-auto`, `new-chat-mode-full` (the chip says Ask), `new-chat-mode-unreadable` (its read
 * fails, so the chip says Ask) and `new-chat-mode-picked` (the setting is Auto, and Workspace was picked by hand).
 * `new-chat-mode-refused`: Send was turned down because the mode had just changed, so the text is still in the box.
 */
export const NEW_CHAT_SCENES = ['new-chat-setup-failed', 'new-chat-library', 'new-chat-warmup', 'new-chat-send-error', 'new-chat-assistant', 'new-chat-doc-brief', 'create-failed', 'skill-prompt', 'new-chat-folder-own-fixed', 'new-chat-folder-own-add', 'new-chat-folder-project-fixed', 'new-chat-folder-project-add', 'new-chat-folder-picker', 'new-chat-folder-picked', 'new-chat-folder-refused', 'new-chat-folder-outside-home', 'new-chat-agent-missing', 'new-chat-agent-invalid', 'new-chat-agent-cant-download', 'new-chat-agent-downloading', 'new-chat-agent-pc-only', 'new-chat-agent-fallback', 'new-chat-agent-fallback-download', 'new-chat-agent-ready', 'new-chat-agent-fast', 'new-chat-one-agent', 'new-chat-starters', 'new-chat-starters-none', 'new-chat-research-off', 'new-chat-research-on', 'new-chat-internet-off', 'new-chat-research-internet-off', 'new-chat-harness-notice', 'new-chat-harness-refused', 'new-chat-harness-read-failed', 'new-chat-moved-model', 'new-chat-restore-failed', 'new-chat-mode-ask', 'new-chat-mode-auto', 'new-chat-mode-full', 'new-chat-mode-unreadable', 'new-chat-mode-picked', 'new-chat-mode-refused', 'new-chat-failed-files'] as const;
export type NewChatScene = (typeof NEW_CHAT_SCENES)[number];

const READY = {
    lemonade_running: true, context_size_sufficient: true, model_context_size: 65536, download_progress: null,
    init_state: 'ready', model_loaded: 'Gemma-4-E4B-it-GGUF',
} as unknown as SystemStatus;

// The chip reads Local only when the PC reports a model in use; without one it says Mode, as the desktop does.
const LOCAL_MODEL: ActiveModel = { provider: 'local', model: 'Gemma-4-E4B-it-GGUF', display_name: 'Gemma 4 E4B', label: null, remote: false, is_default: true, downloaded: true };

const START: StartScreen = { cards: [], working_folder: { path: '/Users/Shared/GAIA demo/Documents', name: 'Documents', gaia_folder: false, choosable: false } };

const PICKED = '/Users/Shared/Projects/site-redesign';
const CREDENTIALS = '/Users/Shared/.password-store/work';
const OUTSIDE_HOME = '/Volumes/Archive/site-copy';
const OWN = { path: '/Users/Shared/GAIA/documents', name: 'documents', gaia_folder: true, choosable: true };
const PROJECT = { path: '/Users/Shared/demo-project', name: 'demo-project', gaia_folder: false, choosable: true };
const FOLDERS: Partial<Record<NewChatScene, StartScreen['working_folder']>> = {
    'new-chat-folder-own-fixed': { ...OWN, choosable: false },
    'new-chat-folder-own-add': OWN,
    'new-chat-folder-project-fixed': { ...PROJECT, choosable: false },
    'new-chat-folder-project-add': PROJECT,
    'new-chat-folder-picker': OWN,
    'new-chat-folder-picked': OWN,
    'new-chat-folder-refused': OWN,
    'new-chat-folder-outside-home': OWN,
};
// The PC's 403s for a folder it won't give this phone (`device_pick_refusal` in files.py).
const REFUSALS: Partial<Record<NewChatScene, { folder: string; code: string; message: string }>> = {
    'new-chat-folder-refused': { folder: CREDENTIALS, code: 'device_folder_withheld', message: "GAIA doesn't give a paired device this folder: it holds credentials or keys." },
    'new-chat-folder-outside-home': { folder: OUTSIDE_HOME, code: 'device_folder_outside_home', message: "Away from the PC, GAIA browses only your home folder on the PC, as the PC's own folder picker does." },
};
const entry = (name: string, type: 'folder' | 'file') => ({ name, path: `/Users/Shared/Projects/${name}`, type });
const PROJECTS = {
    current_path: '/Users/Shared/Projects',
    parent_path: '/Users/Shared',
    entries: [entry('.cache', 'folder'), entry('quarterly-report', 'folder'), entry('site-redesign', 'folder'), entry('budget.xlsx', 'file'), entry('notes.txt', 'file')],
    quick_links: [{ name: 'Home', path: '/Users/Shared', icon: 'home' }, { name: 'Documents', path: '/Users/Shared/Documents', icon: 'documents' }],
};

const DOC = (n: number, name: string) => ({
    id: `d${n}`, filename: name, filepath: `/Users/Shared/GAIA demo/Documents/${name}`, file_size: 20_000, chunk_count: 5,
    indexed_at: '2026-11-16T09:00:00Z', indexing_status: 'complete',
});
const DOCUMENTS = [DOC(1, 'board-notes.pdf'), DOC(2, 'q3-summary.md'), DOC(3, 'forecast.csv')];

const GAIACPP_MISSING = { code: 'gaiacpp_missing' as const, detail: 'gaiacpp is chosen as the agent but it is not installed on this PC (looked in: /Users/Shared/GAIA/bin/gaiacpp).' };
const AGENT_PROBLEMS: Partial<Record<NewChatScene, StartScreen>> = {
    'new-chat-agent-missing': { ...START, skills_error: 'gaiacpp is not installed', agent_problem: GAIACPP_MISSING },
    'new-chat-agent-invalid': { ...START, skills_error: 'gaiacpp failed its check', agent_problem: { code: 'gaiacpp_invalid', detail: 'gaiacpp no longer matches its download: sha256 3f1c… expected 9ab0….' } },
    'new-chat-agent-cant-download': { ...START, skills_error: 'gaiacpp is not installed', agent_problem: GAIACPP_MISSING },
    'new-chat-agent-downloading': { ...START, skills_error: 'gaiacpp is not installed', agent_problem: GAIACPP_MISSING },
    'new-chat-agent-pc-only': { ...START, skills_error: 'gaiacpp is not installed', agent_problem: GAIACPP_MISSING },
    'new-chat-agent-fallback': { ...START, skills_error: 'gaiacpp is not installed', agent_problem: GAIACPP_MISSING },
    'new-chat-agent-fallback-download': { ...START, skills_error: 'gaiacpp is not installed', agent_problem: GAIACPP_MISSING },
    'new-chat-agent-ready': { ...START, skills_error: 'gaiacpp is not installed', agent_problem: GAIACPP_MISSING },
};
const GETTABLE = { installed: false, size_bytes: 9_400_000, can_download: true };
const MISSING_LISTING = withAgent(ONE_AGENT, GETTABLE);
const OLD_PC_LISTING = withAgent(TWO_AGENTS, GETTABLE);
const AGENT_DOWNLOADING = { state: 'downloading' as const, bytes_done: 3_100_000, bytes_total: 9_400_000, error: null };
const AGENT_LISTINGS: Partial<Record<NewChatScene, AgentPrograms | Error>> = {
    'new-chat-agent-fallback': withAgent(OLD_PC_LISTING, { can_download: false, size_bytes: null }),
    'new-chat-agent-fallback-download': OLD_PC_LISTING,
    'new-chat-agent-ready': OLD_PC_LISTING,
    'new-chat-agent-cant-download': withAgent(MISSING_LISTING, { can_download: false, unavailable_code: 'no_release', unavailable_reason: 'No gaiacpp build for this GAIA release.' }),
    'new-chat-agent-downloading': { ...MISSING_LISTING, download: AGENT_DOWNLOADING },
    'new-chat-agent-pc-only': new GaiaApiError(403, PC_ONLY_REFUSAL),
};

const START_MODES: Partial<Record<NewChatScene, DefaultPermissionMode>> = { 'new-chat-mode-ask': 'ask', 'new-chat-mode-auto': 'auto', 'new-chat-mode-full': 'full_access', 'new-chat-mode-picked': 'auto', 'new-chat-mode-refused': 'auto' };

function clientFor(state: NewChatScene) {
    const base = { start: START, status: READY, activeModel: LOCAL_MODEL };
    const defaultPermissionMode = START_MODES[state];
    if (defaultPermissionMode) return createFakeClient({ ...base, defaultPermissionMode });
    if (state === 'new-chat-mode-unreadable') return { ...createFakeClient({ ...base, defaultPermissionMode: 'auto' }), listAllPermissions: () => Promise.reject(new GaiaApiError(500, 'permissions table is locked')) };
    const agentStart = AGENT_PROBLEMS[state];
    if (agentStart) {
        return createFakeClient({ ...base, start: agentStart, agentPrograms: AGENT_LISTINGS[state] ?? MISSING_LISTING, ...(state === 'new-chat-agent-downloading' ? { agentDownloads: [AGENT_DOWNLOADING] } : {}), ...(state === 'new-chat-agent-ready' ? { agentDownloads: [{ ...AGENT_DOWNLOADING, state: 'done' as const, bytes_done: 9_400_000 }] } : {}) });
    }
    // APP-27: the one-time lighter-mode notice; Use everything refused while a chat answers; the Features read failing.
    if (state === 'new-chat-harness-notice') return createFakeClient({ ...base, harness: harnessIn('light', { notice: true }) });
    if (state === 'new-chat-harness-refused') {
        const refusal = new GaiaApiError(409, 'GAIA is answering in a chat.', undefined, undefined, { status: 'features_chat_busy' });
        return createFakeClient({ ...base, harness: harnessIn('light', { notice: true }), harnessError: refusal });
    }
    if (state === 'new-chat-harness-read-failed') return createFakeClient({ ...base, harness: new GaiaApiError(500, 'harness_modes.json is not valid JSON') });
    if (state === 'new-chat-setup-failed') {
        return createFakeClient({ ...base, status: { ...READY, model_loaded: null, setup_error: 'The model download stopped at 41%.' } as unknown as SystemStatus });
    }
    if (state === 'new-chat-library') {
        return createFakeClient({ ...base, documents: { documents: DOCUMENTS, total: 3, total_chunks: 15, total_size_bytes: 60_000 } } as Parameters<typeof createFakeClient>[0]);
    }
    if (state === 'new-chat-doc-brief') {
        const card = { skill: 'document-brief', title: 'Ask about your documents', note: 'Attach your library and ask.', prompt: 'What do my documents say?', needs_input: false };
        return createFakeClient({ ...base, start: { ...START, cards: [card] }, documents: { documents: DOCUMENTS, total: 3, total_chunks: 15, total_size_bytes: 60_000 } } as Parameters<typeof createFakeClient>[0]);
    }
    if (state === 'new-chat-starters') {
        const cards = [
            { skill: 'document-brief', title: 'Ask about your documents', note: '3 indexed documents', prompt: 'Using my indexed documents, give me the key points.', needs_input: false },
            { skill: 'research-report', title: 'Research a topic', note: 'A cited report from the web', prompt: 'Research and write a short cited report on: ', needs_input: true },
            { skill: 'coding', title: 'Work on code', note: 'In my-project', prompt: 'Look around my-project and tell me what this project does.', needs_input: false },
        ];
        return createFakeClient({ ...base, start: { ...START, cards } });
    }
    if (state === 'new-chat-warmup') {
        const warmUp = { state: 'warming', elapsed_seconds: 12, model: 'Gemma-4-E4B-it-GGUF', device: 'gpu' } as const;
        return createFakeClient({ ...base, warmUp, status: { ...READY, warm_up: warmUp } as unknown as SystemStatus });
    }
    if (state === 'new-chat-agent-fast' || state === 'new-chat-one-agent') {
        const settings = {
            custom_model: null, model_status: null, dynamic_tools: false, dynamic_tools_locked: false,
            agent_mode: 'manual', network_policy: 'cloud_allowed', flagship_agent: 'gaiacpp', gaiacpp_available: true,
        } as Settings;
        return createFakeClient({ ...base, settings, agentPrograms: state === 'new-chat-agent-fast' ? TWO_AGENTS : ONE_AGENT });
    }
    const folder = FOLDERS[state];
    if (folder) {
        const fake = createFakeClient({ ...base, start: { cards: [], working_folder: folder }, fileFolders: { '': PROJECTS } });
        const refusal = REFUSALS[state];
        if (!refusal) return fake;
        const { code, message } = refusal;
        return { ...fake, createSession: () => Promise.reject(new GaiaApiError(403, message, undefined, undefined, { code, message })) };
    }
    if (state === 'new-chat-assistant') {
        return createFakeClient({ ...base, start: { ...START, skills_error: 'Could not list skills: agent process exited with code 1' } });
    }
    if (state === 'new-chat-moved-model' || state === 'new-chat-restore-failed') return createFakeClient({ ...base, activeModel: { ...LOCAL_MODEL, provider: 'fireworks', model: 'accounts/fireworks/models/kimi-k2p6', display_name: 'Kimi K2.6', remote: true, inference_remote: true, restore: { ...(state === 'new-chat-restore-failed' ? FAILED_RESTORE : { status: 'none' as const, message: null }), moved_from: 'accounts/fireworks/models/kimi-k2-instruct', moved_to: 'accounts/fireworks/models/kimi-k2p6' } } });
    const fake = createFakeClient(base);
    if (state === 'create-failed') {
        return { ...fake, createSession: () => Promise.reject(new GaiaNetworkError('http://pc.local:4200/api/sessions', new Error('Network request failed'))) };
    }
    return { ...fake, createSession: () => Promise.reject(new GaiaApiError(500, 'database is locked')) };
}

const SEND_ERROR = ['Summarize the board notes for me', 'Then draft the invitation'];
const REFUSED = ['Review the site copy for typos'];

export function NewChatScenes({ state }: { state: NewChatScene }) {
    const t = useT();
    const client = useMemo(() => clientFor(state), [state]);
    const queryClient = useMemo(() => new QueryClient({ defaultOptions: { queries: { retry: false } } }), []);
    const noop = () => undefined;
    useWaitingScene('', state === 'new-chat-send-error' ? SEND_ERROR : REFUSALS[state] ? REFUSED : undefined);
    useEffect(() => {
        if (state !== 'new-chat-library') return undefined;
        useNextChatDocs.getState().add(['d1', 'd2']);
        return () => useNextChatDocs.getState().clear();
    }, [state]);
    useEffect(() => {
        useResearchStore.getState().setResearch(null, state === 'new-chat-research-on' || state === 'new-chat-research-internet-off');
        return () => useResearchStore.getState().setResearch(null, false);
    }, [state]);
    useEffect(() => {
        if (state !== 'new-chat-folder-picked' && !REFUSALS[state]) return undefined;
        useNextChatFolder.getState().set(REFUSALS[state]?.folder ?? PICKED);
        return () => useNextChatFolder.getState().set(null);
    }, [state]);
    return (
        <QueryClientProvider client={queryClient}>
            <GaiaClientProvider client={client}>
                <UIProvider>
                    <SheetScope>
                        <NewChatScreen
                            onOpen={noop}
                            onChooseDocuments={noop}
                            initialPicking={state === 'new-chat-folder-picker'}
                            initialInternetOff={state === 'new-chat-internet-off' || state === 'new-chat-research-internet-off'}
                            initialMode={state === 'new-chat-mode-picked' ? 'workspace' : undefined}
                            initialSendRefused={state === 'new-chat-mode-refused'}
                            initialFiles={state === 'new-chat-failed-files' ? FAILED_FILES : undefined}
                            initialText={state === 'new-chat-failed-files' ? 'Summarize these' : state === 'create-failed' ||state === 'new-chat-mode-refused' ? 'Draft a status update for the team' : state === 'new-chat-agent-ready' ? 'Plan my week' : state === 'skill-prompt' ? 'Compare these two quotes' : undefined}
                            prompt={state === 'skill-prompt' ? { id: 'skill:summarize', text: t('settings.skills.tryPrompt', { name: 'summarize' }) } : undefined}
                        />
                    </SheetScope>
                </UIProvider>
            </GaiaClientProvider>
        </QueryClientProvider>
    );
}
