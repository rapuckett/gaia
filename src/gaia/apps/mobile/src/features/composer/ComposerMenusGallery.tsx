// Copyright(C) 2026 Advanced Micro Devices, Inc. All rights reserved.
// SPDX-License-Identifier: MIT

import { ref } from '@webui/i18n/registry';
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { useRouter } from 'expo-router';
import { useEffect, useMemo, useState } from 'react';

import type { ActiveModel, SkillInfo, ChatSpending, CommandsAskReason, PermissionMode, ContextUsage, LocalModelStatus, ProviderModel, RunModesView } from '@/api/client.types';
import { GaiaApiError } from '@/api/errors';
import { createFakeClient } from '@/api/fake';
import { GaiaClientProvider } from '@/data';
import { ConnectionBanner } from '@/features/banners/ConnectionBanner';
import { HistoryNotice } from '@/features/chat/HistoryNotice';
import { useT } from '@/i18n/useT';
import { useLocaleStore } from '@/state/locale';
import { usePcReachStore } from '@/state/pcReach';
import { setGalleryOfflineEngine, useGalleryOfflineEngineSet } from '@/features/offline/offlineStore';
import { downloadState, fakeOfflineEngine, READY_FOLDER } from '@/test-support/fakeOfflineEngine';
import { tEn } from '@webui/i18n/translator';
import { usePickLoadStore } from '@/state/pickLoad';
import { Screen, SheetScope, Stack, UIProvider } from '@/ui';

import { Composer } from './Composer';
import { FolderChip } from './FolderChip';
import { PermissionChip } from './PermissionChip';
import type { Attachment, Attachments } from './useAttachments';
import type { HeldMessage } from './composerQueue';
import { QueuedMessages } from './QueuedMessages';
import { ContextMeter, ContextWarning } from './ContextMeter';
import type { ComposerOptions } from './composerOptions';
import { LOST_ACTIVE } from '@/features/model/lostScene';
import { RunModeChip } from './RunModeChip';
import { SpendMeter } from './SpendMeter';
import { useResearch } from './ResearchChip';
import { useResearchStore } from '@/state/research';

/** Developer gallery (`/dev/composer?state=`): the context meter, spend meter, run mode menu and picked-model load banner in each state. */
export const COMPOSER_MENU_STATES = ['context', 'meterLow', 'meterHigh', 'warning', 'spend', 'spendOpen', 'cloudRow', 'cloudRowLong', 'cloudRowAr', 'cloudRowSheet', 'permissionMenu', 'permissionAsk', 'permissionFull', 'permissionFullWaiting', 'permissionAuto', 'permissionAutoMenu', 'permissionAutoWaiting', 'permissionChecking', 'permissionUnknown', 'permissionWorkspaceMenu', 'permissionWorkspaceNotInstalled', 'permissionWorkspaceUnsupportedOs', 'permissionWorkspaceBlocked', 'permissionWorkspaceNoFolders', 'private-on', 'private-memoryOff', 'private-menu', 'folder-own', 'folder-add', 'menu', 'menuInfo', 'menuEmpty', 'menuSwitching', 'pickLoading', 'pickFailed', 'attachPaste', 'menuCloud', 'menuNeverStarted', 'menuOpen', 'menuNoKey', 'menuKeyNotWorking', 'menuConsent', 'menuDownload', 'menuDownloading', 'menuQueued', 'menuQueuedFailed', 'menuCloudInUse', 'skills', 'skillsFiltered', 'skillsLoading', 'skillsFailed', 'research-off', 'research-on', 'research-skills', 'options-open', 'options-open-chat', 'options-open-hybrid', 'options-open-no-place', 'chipHybrid', 'chipNoPlace', 'chipLost', 'menuLost', 'menuPhone', 'menuWaiting', 'menuSlow', 'menuAway', 'menuAwayNoFit', 'attachment-undo', 'queued-undo'] as const;
export type ComposerMenuState = (typeof COMPOSER_MENU_STATES)[number];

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
    turns_hidden: 2,
    at_risk: [],
    at_risk_tokens: 0,
    tokenizer: { exact: true, model: 'Gemma-4-E4B-it-GGUF' },
    categories: [],
    tool_loading: { loaded: [], on_demand: [] },
    model: 'Gemma-4-E4B-it-GGUF',
    model_window: 131072,
    context_state: { put_away: { results: 0, tokens: 0 }, summarized: { turns: 0, tokens: 0, summary_tokens: 0 } },
};

const SPEND: ChatSpending = {
    paid: true,
    model: 'accounts/fireworks/models/qwen3p6',
    chat: {
        usd: 0.0412,
        answers: 3,
        unpriced_answers: 1,
        items: [
            { message_id: 1, created_at: '2026-11-15T09:12:00Z', model: null, kind: 'estimate', usd: 0.0153 },
            { message_id: 2, created_at: '2026-11-15T09:20:00Z', model: null, kind: 'estimate', usd: 0.0259 },
            { message_id: 3, created_at: '2026-11-15T09:31:00Z', model: null, kind: 'unreported', usd: null },
        ],
    },
    today: { usd: 0.1807, answers: 9, unpriced_answers: 1, chats: 4, since: '2026-11-15T00:00:00Z' },
    price_source: 'list',
};

const LONG_SPEND: ChatSpending = { ...SPEND, chat: { usd: 12.34, answers: 40, unpriced_answers: 0, items: [] }, today: { usd: 56.78, answers: 90, unpriced_answers: 0, chats: 6, since: '2026-11-15T00:00:00Z' } };
const ZERO_SPEND: ChatSpending = { ...SPEND, chat: { usd: 0, answers: 0, unpriced_answers: 0, items: [] }, today: { usd: 0, answers: 0, unpriced_answers: 0, chats: 0, since: '2026-11-15T00:00:00Z' } };

const model = (id: string, extra: Partial<ProviderModel> = {}): ProviderModel =>
    ({ id, display_name: NAMES[id] ?? id.replace(/-GGUF$/, ''), context_length: 65536, downloaded: true, labels: [], rank: null, note: null, evidence: null, state: 'downloaded', size_gb: 5.1, available: true, ...extra }) as ProviderModel;

const CLOUD_ID = 'accounts/fireworks/models/qwen3p6';
/** The names the PC's model list gives, as the chip and the mode rows show them. */
const NAMES: Record<string, string> = {
    'Gemma-4-E4B-it-GGUF': 'Gemma 4 E4B (Multimodal)',
    'Qwen3-4B-Instruct-GGUF': 'Qwen3 4B Instruct',
    'Qwen3.6-35B-A3B-GGUF': 'Qwen3.6 35B A3B (Multimodal)',
    'Qwen3-VL-4B-Instruct-GGUF': 'Qwen3-VL 4B Instruct',
};
const CLOUD_NOTICE = tEn('providers.fireworks.notice');
const CLOUD = [model(CLOUD_ID, { display_name: 'Qwen3.6', size_gb: null })];

const MENU_STATES: readonly string[] = ['menu', 'menuInfo', 'menuEmpty', 'menuSwitching', 'menuCloud', 'menuNeverStarted', 'menuOpen', 'menuNoKey', 'menuKeyNotWorking', 'menuConsent', 'menuDownload', 'menuDownloading', 'menuQueued', 'menuQueuedFailed', 'menuCloudInUse', 'menuLost', 'menuPhone', 'menuWaiting', 'menuSlow', 'menuAway', 'menuAwayNoFit'];

/** The model sheet with "On this phone", on the fake engine; the waiting ones show what an unanswered or unreachable PC looks like. */
const PHONE_STATES: readonly string[] = ['menuPhone', 'menuWaiting', 'menuSlow', 'menuAway', 'menuAwayNoFit'];

/** True once a scene's fake phone engine and PC reach are in place. */
function usePhoneScene(state: ComposerMenuState): boolean {
    const wanted = PHONE_STATES.includes(state);
    useEffect(() => {
        if (!wanted) return undefined;
        // A phone without the memory for any on-device model has downloaded none.
        const noFit = state === 'menuAwayNoFit';
        setGalleryOfflineEngine(
            fakeOfflineEngine(READY_FOLDER, {
                download: downloadState(noFit ? 'none' : 'ready'),
                smallDownload: downloadState('none', {}, 'small'),
                ...(noFit ? { physical: 4 * 1024 ** 3, available: 1_000_000_000 } : null),
            }).native,
        );
        if (state === 'menuAway' || noFit) usePcReachStore.setState({ reach: 'unreachable', catchingUp: false });
        return () => {
            setGalleryOfflineEngine(null);
            usePcReachStore.setState({ reach: 'answered', catchingUp: false });
        };
    }, [state, wanted]);
    return useGalleryOfflineEngineSet() || !wanted;
}

/** Both run modes, `local` set to `localChat`; Cloud runs Qwen3.6 on Fireworks. */
function runModes(cloudActive: boolean, localChat: string, localName: string): RunModesView {
    const chat = (model: string, display_name: string, provider: 'local' | 'fireworks') => ({
        model, display_name, provider, provider_name: provider === 'fireworks' ? 'Fireworks AI' : null, default_model: model, default_display_name: display_name, customized: false,
    });
    return {
        active: cloudActive ? 'cloud' : 'local',
        modes: [
            { id: 'local', active: !cloudActive, chat: chat(localChat, localName, 'local'), capabilities: [] },
            { id: 'cloud', active: cloudActive, chat: chat(CLOUD_ID, 'Qwen3.6', 'fireworks'), capabilities: [] },
        ],
    };
}

const skill = (name: string, description: string): SkillInfo => ({ name, description, version: null, tier: null, tools: [], path: `/skills/${name}`, always_on: false });
const SKILLS = [
    skill('summarize', 'Summarize a document or a long chat. Keeps the key points and decisions.'),
    skill('coding', 'Write, run and fix code in a folder you choose.'),
    skill('file-ops', 'Find, move and rename files.'),
    skill('image-gen', 'Draw an image from a description.'),
    skill('inbox-triage', 'Sort new mail by what needs a reply.'),
];

const OWN_FOLDER = { path: '/Users/Shared/GAIA demo/.gaia/documents', name: 'documents', gaia_folder: true, choosable: false };

/** Why commands still ask, by scene; the PC's words for each come from its catalog. */
const WORKSPACE_REASON: Partial<Record<ComposerMenuState, CommandsAskReason>> = {
    permissionWorkspaceNotInstalled: 'not_installed',
    permissionWorkspaceUnsupportedOs: 'unsupported_os',
    permissionWorkspaceBlocked: 'blocked',
};
// The PC's refusal for a chat with no folders (ui/routers/chat.py).
const WORKSPACE_NO_FOLDERS = "Add a folder to this chat first: Workspace access covers only the chat's folders.";

/** The left-hand chip under test; the permission chip keeps its own state so a tap flips it. */
function LeftChip({ state }: { state: ComposerMenuState }) {
    const [mode, setMode] = useState<PermissionMode>(
        state === 'permissionFull' || state === 'permissionFullWaiting' ? 'full_access' : state.startsWith('permissionAuto') ? 'auto' : 'ask',
    );
    if (state.startsWith('permissionWorkspace')) {
        const reason = WORKSPACE_REASON[state];
        if (state === 'permissionWorkspaceNoFolders') {
            const refusal = new GaiaApiError(409, WORKSPACE_NO_FOLDERS);
            return <PermissionChip mode="ask" onChange={() => Promise.reject(refusal)} initialOpen initialError={refusal} />;
        }
        return <PermissionChip mode="workspace" commandsAsk={reason ?? null} onChange={setMode} initialOpen />;
    }
    if (state === 'permissionChecking' || state === 'permissionUnknown') {
        return <PermissionChip mode={null} readFailed={state === 'permissionUnknown'} onChange={setMode} />;
    }
    if (['permissionMenu', 'permissionAsk', 'permissionFull', 'permissionFullWaiting', 'permissionAuto', 'permissionAutoMenu', 'permissionAutoWaiting'].includes(state)) {
        const waiting = state === 'permissionFullWaiting' || state === 'permissionAutoWaiting';
        return <PermissionChip mode={mode} onChange={setMode} initialOpen={state === 'permissionMenu' || state === 'permissionAutoMenu' || waiting} promptWaiting={waiting} />;
    }
    if (state === 'folder-own') return <FolderChip folder={OWN_FOLDER} />;
    if (state === 'folder-add') return <FolderChip folder={{ ...OWN_FOLDER, choosable: true }} />;
    return null;
}

const NO_ATTACHMENTS: Attachments = { items: [], add: () => undefined, addFailed: () => undefined, remove: () => undefined, restore: () => undefined, similar: [], resolveSimilar: () => undefined, retryFailed: () => undefined, clear: () => undefined, uploading: false, hasUploaded: false, compose: (text) => text };

const LOCAL = [
    model('Gemma-4-E4B-it-GGUF', { support: 'verified', state: 'loaded', size_gb: 5.1, tokens_per_second: 31.6, placement: { label: 'GPU · Vulkan', source: 'reported', device: 'gpu', backend: 'vulkan', warning: null } as ProviderModel['placement'] }),
    model('Qwen3-4B-Instruct-GGUF', { support: 'untested', size_gb: 2.5 }),
    model('Qwen3.6-35B-A3B-GGUF', { support: 'verified', downloaded: false, state: 'not_downloaded', size_gb: 23.3, placement: { label: 'GPU · Vulkan', source: 'expected', device: 'gpu', backend: 'vulkan', warning: 'Needs about 27 GB; this PC has less free right now.' } as ProviderModel['placement'] }),
    model('Qwen3-VL-4B-Instruct-GGUF', { support: 'untested', downloaded: false, state: 'not_downloaded', size_gb: 3.3, download_progress: { state: 'downloading', percent: 42 } as ProviderModel['download_progress'] }),
];

const LOCAL_STATUS: LocalModelStatus = {
    state: 'loaded', active_model: 'Gemma-4-E4B-it-GGUF', active_display_name: 'Gemma 4 E4B', active_remote: false, model: 'Gemma-4-E4B-it-GGUF',
    display_name: 'Gemma 4 E4B', placement: null, ctx_size: 65536, memory: null, memory_error: null, error: null, base_url: null, owner: 'gaia', busy: false, restarting: false, restart_error: null,
};

const OPTION_SCENES: readonly string[] = ['options-open', 'options-open-chat', 'options-open-hybrid', 'options-open-no-place', 'private-on', 'private-memoryOff', 'private-menu', 'attachment-undo', 'queued-undo'];
const att = (id: string, name: string): Attachment => ({ id, key: id, name, uri: '', isImage: false, isMedia: false, status: 'uploaded' });
const HELD: HeldMessage[] = [
    { id: 1, text: 'Check the budget numbers once you are done', state: 'queued' },
    { id: 2, text: 'Then draft a short summary for the team', state: 'queued' },
];

/** The + "Message options" sheet (new chat, open chat) and the Undo bars after removing an attachment or a queued message; the Runs on row opens the run mode settings scene. */
function OptionsScene({ state }: { state: ComposerMenuState }) {
    const t = useT();
    const router = useRouter();
    const [research, setResearch] = useState(false);
    const [internet, setInternet] = useState(true);
    const [priv, setPriv] = useState(state === 'private-on');
    const [items, setItems] = useState<Attachment[]>(() => (state === 'attachment-undo' ? [att('a', 'quarterly-report.pdf'), att('b', 'standup-notes.txt')] : []));
    const [held, setHeld] = useState<HeldMessage[]>(HELD);
    const attachments: Attachments = {
        ...NO_ATTACHMENTS,
        items,
        add: () => undefined,
        addFailed: () => undefined,
        remove: (id) => setItems((prev) => prev.filter((i) => i.id !== id)),
        restore: (item, index) => setItems((prev) => [...prev.slice(0, index), item, ...prev.slice(index)]),
        hasUploaded: items.length > 0,
    };
    const openRunMode = () => router.push({ pathname: '/dev/settings', params: { state: 'mode-local' } });
    const options: ComposerOptions = {
        research: { on: research, onChange: setResearch },
        internet: state === 'options-open-chat' ? { kind: 'chat', sessionId: 'dev', onDetails: () => undefined } : { kind: 'switch', on: internet, onChange: setInternet },
        private: state.startsWith('private-') ? { on: priv, onChange: setPriv, disabled: state === 'private-memoryOff', note: state === 'private-memoryOff' ? t('composer.memoryOffTitle') : undefined } : undefined,
        runsOn:
            state === 'options-open-no-place'
                ? { place: null, model: 'Gemma 4 E4B', onOpen: openRunMode }
                : { place: ref('mobileApp.composer.runsOnPlace', { mode: ref(state === 'options-open-hybrid' ? 'runMode.cloud' : 'runMode.local') }), onOpen: openRunMode },
    };
    return (
        <Stack gap="md">
            {state === 'queued-undo' ? (
                <QueuedMessages
                    items={held}
                    replying
                    seedRemove={2}
                    onRemove={(id) => setHeld((prev) => prev.filter((m) => m.id !== id))}
                    onRestore={(item, index) => setHeld((prev) => [...prev.slice(0, index), item, ...prev.slice(index)])}
                    onRetry={() => undefined}
                />
            ) : null}
            <Composer
                onSend={() => undefined}
                onStop={() => undefined}
                running={state === 'queued-undo'}
                attachments={attachments}
                attachMenu={state.startsWith('options-open') || state === 'private-menu' || state === 'private-memoryOff' ? { open: true } : undefined}
                seedRemoveAttachment={state === 'attachment-undo' ? 'a' : undefined}
                options={options}
            />
        </Stack>
    );
}

function ResearchComposer({ state, usage }: { state: ComposerMenuState; usage: ContextUsage }) {
    const research = useResearch('dev');
    const [text, setText] = useState(state === 'research-skills' ? '/' : '');
    useEffect(() => {
        useResearchStore.getState().setResearch('dev', state !== 'research-off');
        return () => useResearchStore.getState().setResearch('dev', false);
    }, [state]);
    return (
        <Composer
            value={text}
            onChange={setText}
            onSend={() => undefined}
            attachments={NO_ATTACHMENTS}
            wrap={research.wrap}
            placeholder={research.placeholder}
            options={{ research: research.option }}
            leftControls={<PermissionChip mode="ask" onChange={() => undefined} />}
            rightControls={
                <ContextMeter usage={usage} onDetails={() => undefined} />
            }
        />
    );
}

export function ComposerMenusGallery({ state }: { state: ComposerMenuState }) {
    const t = useT();
    const cloudRow = state.startsWith('cloudRow');
    const cloud = cloudRow || state === 'spend' || state === 'spendOpen' || state === 'menuCloudInUse' || state === 'menuDownload';
    const spendScene = cloud;
    // The product composer has no run mode chip; only the scenes about its menu keep it.
    const runModeScene = MENU_STATES.includes(state) || state === 'cloudRowSheet' || state === 'chipHybrid' || state === 'chipNoPlace' || state === 'chipLost';
    const chipScene = state.startsWith('permission') || state === 'folder-own' || state === 'folder-add';
    const client = useMemo(() => {
        const noKey = ['menu', 'menuInfo', 'menuSwitching', 'menuNeverStarted', 'menuNoKey', 'menuKeyNotWorking'].includes(state);
        const localId = state === 'menuDownload' ? 'Qwen3.6-35B-A3B-GGUF' : state === 'menuDownloading' ? 'Qwen3-VL-4B-Instruct-GGUF' : 'Gemma-4-E4B-it-GGUF';
        const active = { provider: cloud ? 'fireworks' : 'local', model: cloud ? SPEND.model : 'Gemma-4-E4B-it-GGUF', display_name: cloud ? 'Qwen3.6' : 'Gemma 4 E4B', label: null, remote: cloud, inference_remote: state === 'chipHybrid' ? true : state === 'chipNoPlace' ? null : cloud, ...(state === 'chipHybrid' ? { display_name: 'Hybrid', inference_provider: null } : {}), is_default: true, downloaded: true } as ActiveModel;
        const lost = state === 'chipLost' || state === 'menuLost';
        const base = createFakeClient({
            activeModel: lost ? LOST_ACTIVE : active,
            localModel: cloud ? { ...LOCAL_STATUS, active_remote: true, active_display_name: 'Qwen3.6' } : LOCAL_STATUS,
            chatSpending: state === 'cloudRow' ? ZERO_SPEND : state.startsWith('cloudRow') ? LONG_SPEND : SPEND,
            skills: { skills: SKILLS, invalid: {} },
            providerModels: { local: { provider: 'local', models: state === 'menuEmpty' ? [] : LOCAL }, ...(noKey ? {} : { fireworks: { provider: 'fireworks', models: CLOUD } }) },
            providers: { providers: [
                { id: 'local', name: 'Local', remote: false, configured: true, blocked: false, privacy_notice: '' },
                { id: 'fireworks', name: 'Fireworks AI', remote: true, configured: !noKey, blocked: false, privacy_notice: CLOUD_NOTICE, key_source: state === 'menuKeyNotWorking' ? 'stored' : null },
            ] },
            runModes: runModes(cloud, localId, NAMES[localId]!),
            ...(state === 'menuQueuedFailed' ? { selectError: new GaiaApiError(503, 'The model server is not answering.') } : {}),
        });
        const never = () => new Promise<never>(() => undefined);
        if (state === 'menuSlow' || state === 'menuAway' || state === 'menuAwayNoFit') return { ...base, getRunModes: never };
        if (state === 'menuWaiting') return { ...base, listProviderModels: never };
        if (state === 'skillsLoading') return { ...base, listSkills: () => new Promise<never>(() => undefined) };
        if (state === 'skillsFailed') return { ...base, listSkills: () => Promise.reject(new Error('The PC did not answer.')) };
        return base;
    }, [state, cloud]);
    const queryClient = useMemo(() => new QueryClient({ defaultOptions: { queries: { retry: false } } }), []);
    const noop = () => undefined;
    const seeded = usePhoneScene(state);
    const [text, setText] = useState(state === 'skillsFiltered' ? '/i' : state.startsWith('skills') ? '/' : '');
    useEffect(() => {
        if (state === 'pickLoading') usePickLoadStore.setState({ pickLoad: { model: 'Qwen3.6-35B-A3B-GGUF', seconds: 14, error: null } });
        else if (state === 'pickFailed') usePickLoadStore.setState({ pickLoad: { model: 'Qwen3.6-35B-A3B-GGUF', seconds: 0, error: { reason: 'Not enough free memory to load the model.' } } });
        return () => usePickLoadStore.getState().clear();
    }, [state]);
    useEffect(() => {
        if (state !== 'cloudRowAr') return;
        useLocaleStore.setState({ locale: 'ar' });
        return () => useLocaleStore.setState({ locale: null });
    }, [state]);
    const usage = state === 'meterLow' ? { ...USAGE, used: 19660 } : state === 'meterHigh' ? { ...USAGE, used: 47180 } : state === 'warning' ? { ...USAGE, used: 61000, at_risk: ['What did the vendor contract say about renewal?', 'Summarize the board notes'] } : USAGE;
    return (
        <QueryClientProvider client={queryClient}>
            <GaiaClientProvider client={client}>
                <UIProvider>
                  <SheetScope>
                    {/* Docked in the footer above the keyboard, as ChatScreen does. */}
                    <Screen
                        keyboard="avoid"
                        footerBleed
                        footer={
                        <Stack gap="md">
                            {state === 'warning' ? <HistoryNotice text="Older messages are now out of the model's view (6 turns). Ask me to recall them if you need them." /> : null}
                            {state === 'pickLoading' || state === 'pickFailed' ? (
                                <Stack paddingX="gutter">
                                    <ConnectionBanner />
                                </Stack>
                            ) : null}
                            <ContextWarning usage={state === 'warning' ? usage : null} sessionId="dev" />
                            {OPTION_SCENES.includes(state) ? (
                                <OptionsScene state={state} />
                            ) : state.startsWith('research-') ? (
                                <ResearchComposer state={state} usage={usage} />
                            ) : (
                            <Composer
                                value={text}
                                onChange={setText}
                                onSend={noop}
                                onStop={noop}
                                attachments={state === 'attachPaste' || cloudRow ? NO_ATTACHMENTS : undefined}
                                attachMenu={state === 'attachPaste' ? { open: true, paste: true } : undefined}
                                leftControls={
                                    chipScene ? (
                                        <LeftChip state={state} />
                                    ) : cloudRow ? (
                                        <PermissionChip mode="ask" onChange={noop} />
                                    ) : undefined
                                }
                                rightControls={
                                    chipScene ? undefined : (
                                    <>
                                        <SpendMeter sessionId="dev" busy={false} initialOpen={state === 'spendOpen'} />
                                        {spendScene ? null : <ContextMeter usage={usage} initialOpen={state === 'context'} onDetails={noop} onChangeSize={noop} />}
                                        {runModeScene && seeded ? (
                                        <RunModeChip
                                            sessionId="dev"
                                            initialOpen={MENU_STATES.includes(state) || state === 'cloudRowSheet'}
                                            phone={PHONE_STATES.includes(state) ? { current: null, onChoose: noop } : undefined}
                                            initialExpanded={state === 'cloudRowSheet' ? ['cloud'] : state === 'menuPhone' || state === 'menuWaiting' || state === 'menuInfo' || state === 'menuSwitching' || state === 'menuEmpty' || state === 'menuOpen' || state === 'menuDownloading' ? ['local'] : state === 'menuCloud' || state === 'menuNoKey' || state === 'menuKeyNotWorking' ? ['cloud'] : undefined}
                                            initialInfoRow={state === 'menuInfo' ? 'Qwen3.6-35B-A3B-GGUF' : undefined}
                                            initialSwitchError={state === 'menuNeverStarted' ? t('modelMenu.autoSwitch.neverStarted', { name: 'Qwen3.6-35B-A3B' }) : undefined}
                                            forceSwitching={state === 'menuSwitching' ? 'Qwen3-4B-Instruct-GGUF' : undefined}
                                            initialPick={state === 'menuConsent' ? 'cloud' : state === 'menuDownload' ? 'local' : undefined}
                                            initialQueued={state === 'menuQueued' || state === 'menuQueuedFailed' ? { model: CLOUD_ID, name: 'Qwen3.6', mode: 'cloud' } : undefined}
                                            turnRunning={state === 'menuQueued'}
                                        />
                                        ) : null}
                                    </>
                                    )
                                }
                            />
                            )}
                        </Stack>
                        }
                    />
                  </SheetScope>
                </UIProvider>
            </GaiaClientProvider>
        </QueryClientProvider>
    );
}
