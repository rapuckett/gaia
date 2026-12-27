// Copyright(C) 2026 Advanced Micro Devices, Inc. All rights reserved.
// SPDX-License-Identifier: MIT

// Real screens on a fake PC that a picture script takes away and brings back: `/dev/unreachable?page=<name>`.
// `window.__gaiaPc(true)` takes it away, `(false)` brings it back; `&away=1` opens with it already gone.

import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { useEffect, useState, type ReactNode } from 'react';

import type { GaiaClient } from '@/api/client.types';
import { GaiaNetworkError } from '@/api/errors';
import { createFakeClient } from '@/api/fake';
import { GaiaClientProvider } from '@/data';
import { ChatScreen } from '@/features/chat/ChatScreen';
import { ConnectorsScreen } from '@/features/connectors';
import { DocumentsScreen } from '@/features/documents';
import { DOCUMENTS_SCENES, documentsSceneClient } from '@/features/documents/devScenes';
import { MemoryScreen } from '@/features/memory';
import { memoryScene } from '@/features/memory/devScenes';
import { SchedulesScreen } from '@/features/schedules';
import { SCHEDULE_SCENES, schedulesSceneClient } from '@/features/schedules/devScenes';
import { SETTINGS_SCENES, settingsSceneClient } from '@/features/settings/devScenes';
import { SettingsSectionScreen } from '@/features/settings/SettingsSectionScreen';
import { SkillsScreen } from '@/features/skills';
import { SpeechScene } from '@/features/voice/speechSettingsScene';
import { usePcReachStore } from '@/state/pcReach';
import { useUnreachableSignStore } from '@/state/unreachableSign';
import { ScreenBannerProvider, UIProvider } from '@/ui';

const settings = (name: string) => () => settingsSceneClient(SETTINGS_SCENES[name]!);
const noop = () => undefined;

const CONNECTORS = [
    { id: 'github', display_name: 'GitHub', type: 'oauth_pkce', description: '', configured: true, configurable: true, enabled: true, account_id: 'you@example.com', activations: {} },
    { id: 'slack', display_name: 'Slack', type: 'mcp_server', description: '', configured: true, configurable: true, enabled: true, account_id: null, activations: {} },
];
const CONNECTOR_AGENT = {
    id: 'gaia', namespaced_agent_id: 'builtin:gaia', name: 'GAIA', description: '', source: 'builtin', conversation_starters: [], models: [],
    required_connections: [{ connector_id: 'github', scopes: ['repo'] }, { connector_id: 'slack', scopes: [] }],
};
const CHAT_ID = 'scene-chat';
const CHAT = {
    id: CHAT_ID, title: 'Three recipes for a quiet Sunday dinner', created_at: '2026-12-23T10:00:00Z', updated_at: '2026-12-23T10:00:00Z',
    model: '', system_prompt: null, message_count: 0, document_ids: [],
};

/** Each page's fake PC, and the screen; a name with no screen is the Settings section of that name. */
export const PAGE_SCENES: Record<string, { client: () => GaiaClient; screen?: () => ReactNode }> = {
    setup: { client: settings('gpu-adjustable-setup') },
    mode: { client: settings('mode-local') },
    model: { client: settings('model-top') },
    features: { client: settings('features-auto') },
    images: { client: settings('images-normal') },
    voice: { client: settings('voice-settings') },
    privacy: { client: settings('privacy-retention') },
    advanced: { client: settings('advanced-top') },
    developer: { client: settings('dev-mcp-ok') },
    messaging: { client: settings('msg-paired') },
    automations: { client: settings('automations-list') },
    'memory-settings': { client: settings('memory-summarize') },
    skills: { client: settings('skills-long') },
    permissions: { client: settings('perm-saved') },
    memory: { client: () => memoryScene('on'), screen: () => <MemoryScreen onBack={noop} onOpenUnreadImages={noop} /> },
    documents: { client: () => documentsSceneClient(DOCUMENTS_SCENES.library!), screen: () => <DocumentsScreen /> },
    'skills-library': { client: settings('skills-long'), screen: () => <SkillsScreen onTry={noop} /> },
    scheduled: { client: () => schedulesSceneClient(SCHEDULE_SCENES.list), screen: () => <SchedulesScreen onOpenChat={noop} onOpenUnreadImages={noop} onOpenAutomations={noop} /> },
    connectors: { client: () => createFakeClient({ connectors: CONNECTORS as never, agents: [CONNECTOR_AGENT] as never }), screen: () => <ConnectorsScreen /> },
    chat: { client: () => createFakeClient({ sessions: [CHAT] }), screen: () => <ChatScreen sessionId={CHAT_ID} /> },
};

function takeAway(pc: { away: boolean }, away: boolean, queryClient: QueryClient) {
    pc.away = away;
    usePcReachStore.setState({ reach: away ? 'unreachable' : 'answered', catchingUp: false });
    useUnreachableSignStore.setState({ shown: away });
    void queryClient.invalidateQueries();
}

export function PageScene({ page, away }: { page: string; away: boolean }) {
    const scene = PAGE_SCENES[page]!;
    const [queryClient] = useState(() => new QueryClient({ defaultOptions: { queries: { retry: false } } }));
    const [{ pc, client }] = useState(() => {
        const state = { away };
        const wrapped = new Proxy(scene.client(), {
            get(target, key, receiver) {
                const value: unknown = Reflect.get(target, key, receiver);
                if (typeof value !== 'function') return value;
                return (...args: unknown[]) =>
                    state.away ? Promise.reject(new GaiaNetworkError('https://192.168.1.20:4243', new Error('Connection refused'))) : (value as (...a: unknown[]) => unknown).apply(target, args);
            },
        });
        return { pc: state, client: wrapped };
    });
    useEffect(() => {
        takeAway(pc, pc.away, queryClient);
        const hook = globalThis as { __gaiaPc?: (gone: boolean) => void };
        hook.__gaiaPc = (gone) => takeAway(pc, gone, queryClient);
        return () => {
            delete hook.__gaiaPc;
            takeAway(pc, false, queryClient);
        };
    }, [pc, queryClient]);
    const content = scene.screen ? scene.screen() : <SettingsSectionScreen />;
    return (
        <QueryClientProvider client={queryClient}>
            <GaiaClientProvider client={client}>
                <UIProvider>
                    <ScreenBannerProvider banner={null}>{page === 'voice' ? <SpeechScene seed="ready">{content}</SpeechScene> : content}</ScreenBannerProvider>
                </UIProvider>
            </GaiaClientProvider>
        </QueryClientProvider>
    );
}
