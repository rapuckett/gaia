// Copyright(C) 2026 Advanced Micro Devices, Inc. All rights reserved.
// SPDX-License-Identifier: MIT

import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { useEffect, useState, type ReactNode } from 'react';
import { View, useWindowDimensions } from 'react-native';

import type { GaiaClient } from '@/api/client.types';
import { GaiaNetworkError } from '@/api/errors';
import { createFakeClient } from '@/api/fake';
import { GaiaClientProvider } from '@/data';
import { ChatDrawerContent } from '@/features/chats/ChatDrawerContent';
import { NAV_ENTRIES } from '@/features/chats/navEntries';
import { useWaitingScene } from '@/features/composer/queueScenes';
import { NewChatScreen } from '@/features/new-chat';
import { ConnectionOverride } from '@/features/pairing/routes';
import { setPairingService } from '@/features/pairing/registry';
import Features from '@/features/settings/panes/Features';
import { SettingsHeader } from '@/features/settings/SettingsHeader';
import { SettingsListScreen } from '@/features/settings/SettingsListScreen';
import { useT } from '@/i18n/useT';
import { PcReachHost } from '@/features/setup/PcReachHost';
import { SetupGate } from '@/features/setup/SetupGate';
import type { ConnectionConfig } from '@/state/connection';
import { markPcReached, resetLastReachedThrottle } from '@/state/pcLastReached';
import { useUnreachableSignStore } from '@/state/unreachableSign';
import { Screen, ScreenBannerProvider, Stack, UIProvider } from '@/ui';

import { UnreachableHost } from './UnreachableHost';

export interface UnreachableScene {
    screen: 'chat' | 'drawer' | 'settings' | 'pane';
    /** The details sheet is up. */
    sheet?: boolean;
    /** The PC also has a Tailscale address. */
    tailnet?: boolean;
    /** It never answered this phone, so there is no "Last connected". */
    never?: boolean;
    /** Messages sent meanwhile, waiting in the new chat. */
    waiting?: readonly string[];
    /** The real start: "Starting GAIA…" over a PC that says nothing. */
    launch?: boolean;
    /** A check goes unanswered, so "Checking…" stays its full 5 s. */
    slowCheck?: boolean;
    /** The PC answers again this long after the scene opens. */
    backAfterMs?: number;
}

export const UNREACHABLE_SCENES = {
    chat: { screen: 'chat' },
    drawer: { screen: 'drawer' },
    settings: { screen: 'settings' },
    pane: { screen: 'pane' },
    sheet: { screen: 'chat', sheet: true },
    'sheet-tailscale': { screen: 'chat', sheet: true, tailnet: true },
    'sheet-never-connected': { screen: 'chat', sheet: true, never: true },
    'sheet-waiting': { screen: 'chat', sheet: true, waiting: ['Summarize the board notes for me', 'Then draft the invitation'] },
    waiting: { screen: 'chat', waiting: ['Summarize the board notes for me', 'Then draft the invitation'] },
    'sheet-checking': { screen: 'chat', sheet: true, slowCheck: true },
    launch: { screen: 'chat', launch: true },
    back: { screen: 'chat', backAfterMs: 5_000 },
} satisfies Record<string, UnreachableScene>;

const HOME = { kind: 'home', origin: 'https://192.168.1.20:4243' } as const;
const TAILNET = { kind: 'tailnet', origin: 'https://100.101.102.103:4243' } as const;
const PC_ID = 'scene-pc';
const noop = () => undefined;

function connectionOf(scene: UnreachableScene): ConnectionConfig {
    const routes = scene.tailnet ? [HOME, TAILNET] : [HOME];
    return { baseUrl: HOME.origin, pcId: PC_ID, pinned: true, origins: routes.map((r) => r.origin), routes };
}

/** A PC that refuses everything, or on `launch` never says a word, until `up()`. */
function awayClient(scene: UnreachableScene, up: () => boolean): GaiaClient {
    const fake = createFakeClient();
    return new Proxy(fake, {
        get(target, key, receiver) {
            const value: unknown = Reflect.get(target, key, receiver);
            if (typeof value !== 'function') return value;
            return (...args: unknown[]) => {
                if (up()) return (value as (...a: unknown[]) => unknown).apply(target, args);
                return scene.launch || (scene.slowCheck && key === 'health') ? new Promise(() => undefined) : Promise.reject(new GaiaNetworkError(HOME.origin, new Error('Connection refused')));
            };
        },
    });
}

function Body({ scene }: { scene: UnreachableScene }) {
    const { height } = useWindowDimensions();
    const t = useT();
    if (scene.screen === 'settings') return <SettingsListScreen />;
    if (scene.screen === 'chat') return <NewChatScreen onOpen={noop} onChooseDocuments={noop} />;
    if (scene.screen === 'pane') {
        return (
            <Screen scroll header={<SettingsHeader title={t('settings.section.features')} backLabel={t('setup.back')} onBack={noop} />}>
                <Stack padding="lg">
                    <Features />
                </Stack>
            </Screen>
        );
    }
    return (
        <View style={{ height }}>
            <ChatDrawerContent onSelect={noop} onClose={noop} onNewChat={noop} onPcs={noop} routeNames={NAV_ENTRIES.map((e) => e.route)} />
        </View>
    );
}

function Hosted({ scene, children }: { scene: UnreachableScene; children: ReactNode }) {
    useWaitingScene('', scene.waiting);
    useEffect(() => {
        if (scene.sheet) useUnreachableSignStore.setState({ open: true });
    }, [scene]);
    return (
        <>
            <PcReachHost />
            <UnreachableHost />
            {children}
        </>
    );
}

/** The app's own screens on a paired PC, "Studio PC", that can't be reached. */
export function UnreachableSceneView({ scene }: { scene: UnreachableScene }) {
    const [queryClient] = useState(() => new QueryClient({ defaultOptions: { queries: { retry: false } } }));
    const [client] = useState(() => {
        const connection = connectionOf(scene);
        const opened = Date.now();
        setPairingService({ list: async () => [{ id: PC_ID, name: 'Studio PC', connection }] } as never);
        resetLastReachedThrottle();
        if (!scene.never) markPcReached(PC_ID, opened - 5 * 60_000);
        return awayClient(scene, () => scene.backAfterMs !== undefined && Date.now() - opened >= scene.backAfterMs);
    });
    const app = (
        <Hosted scene={scene}>
            <Body scene={scene} />
        </Hosted>
    );
    return (
        <QueryClientProvider client={queryClient}>
            <GaiaClientProvider client={client}>
                <UIProvider>
                    <ConnectionOverride.Provider value={connectionOf(scene)}>
                        <ScreenBannerProvider banner={null}>{scene.launch ? <SetupGate>{app}</SetupGate> : app}</ScreenBannerProvider>
                    </ConnectionOverride.Provider>
                </UIProvider>
            </GaiaClientProvider>
        </QueryClientProvider>
    );
}
