// Copyright(C) 2026 Advanced Micro Devices, Inc. All rights reserved.
// SPDX-License-Identifier: MIT

import type { Translate } from '@webui/i18n/translator';
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { Redirect, useLocalSearchParams } from 'expo-router';
import { useEffect, useState } from 'react';

import { GaiaClientProvider } from '@/data';
import { markBackendStalled, queryKeys } from '@/data/queries';
import { ChatAlertNotice, ConnectionBanner } from '@/features/banners/ConnectionBanner';
import { devGalleryEnabled } from '@/features/dev/devGallery';
import { KeyedScene } from '@/features/dev/KeyedScene';
import { NotificationCenterScreen } from '@/features/notifications';
import { chatAlertBanner, goalStoreNotification, NOTIFICATION_SCENES, notificationSceneClient, resolveSceneItems, type NotificationScene } from '@/features/notifications/devScenes';
import NotificationsPane from '@/features/settings/panes/Notifications';
import { setGalleryOfflineEngine, useGalleryOfflineEngineSet } from '@/features/offline/offlineStore';
import { fakeOfflineEngine, READY_FOLDER } from '@/test-support/fakeOfflineEngine';
import { useT } from '@/i18n/useT';
import { SetupGate } from '@/features/setup/SetupGate';
import { IDLE_TURN, useChatStreamStore } from '@/state/chatStreams';
import { useChatAlertBannerStore } from '@/state/chatAlertBanner';
import { useLocaleStore } from '@/state/locale';
import { setNotificationFilter, useNotificationStore } from '@/state/notifications';
import { Screen, ScreenBannerProvider, Stack, Text, UIProvider } from '@/ui';

const noop = () => undefined;

/** The app's notification stores hold the scene: a pending approval is a chat turn blocked on it. */
function seed(scene: NotificationScene, t: Translate) {
    const items = [...(scene.goalStore ? [goalStoreNotification(t)] : []), ...resolveSceneItems(scene, t)];
    useNotificationStore.setState({ items, filter: scene.filter ?? null });
    setNotificationFilter(scene.filter ?? null);
    useChatAlertBannerStore.setState({ alert: null });
    const turns = Object.fromEntries(
        (scene.waiting ?? []).map((confirmId, i) => [
            `dev-chat-${i}`,
            { ...IDLE_TURN, status: 'streaming' as const, pendingPermission: { type: 'permission_request', confirm_id: confirmId, tool: 'run_shell_command', tool_label: 'running command', args: { command: 'git status' } } as never },
        ]),
    );
    useChatStreamStore.setState({ turns });
}

function Body({ scene }: { scene: NotificationScene }) {
    const t = useT();
    if (scene.view === 'center') {
        return (
            <ScreenBannerProvider banner={null}>
                <NotificationCenterScreen onBack={noop} onOpenChat={noop} />
            </ScreenBannerProvider>
        );
    }
    if (scene.view === 'alerts') {
        return (
            <ScreenBannerProvider banner={null}>
                <Screen scroll>
                    <NotificationsPane />
                </Screen>
            </ScreenBannerProvider>
        );
    }
    const placeholder = (
        <Stack padding="lg">
            <Text tone="muted">Chats</Text>
        </Stack>
    );
    if (scene.view === 'gate') {
        return (
            <ScreenBannerProvider banner={scene.ambient ? <ConnectionBanner /> : null}>
                <SetupGate>
                    <Screen>{placeholder}</Screen>
                </SetupGate>
            </ScreenBannerProvider>
        );
    }
    return (
        <ScreenBannerProvider
            banner={
                // The root ChatAlertFeed clears the store's alert (turn seeding, 8 s timer), so the scene hosts its own.
                <Stack gap="sm">
                    {scene.chatAlert ? <ChatAlertNotice alert={chatAlertBanner(scene.chatAlert, t)} /> : null}
                    <ConnectionBanner />
                </Stack>
            }
        >
            <Screen scroll>{placeholder}</Screen>
        </ScreenBannerProvider>
    );
}

function NotificationsView({ found }: { found: NotificationScene }) {
    const t = useT();
    const [queryClient] = useState(() => new QueryClient({ defaultOptions: { queries: { retry: false } } }));
    const [client] = useState(() => notificationSceneClient(found));
    // Seeding writes stores that mounted components read, so it can't run during render.
    useEffect(() => {
        seed(found, t);
    }, [found, t]);
    useEffect(() => {
        if (!found.stalled) return;
        const stall = () => {
            if (queryClient.getQueryState(queryKeys.systemStatus)?.status !== 'success') return false;
            markBackendStalled(queryClient);
            return true;
        };
        if (stall()) return;
        const unsubscribe = queryClient.getQueryCache().subscribe(() => {
            if (stall()) unsubscribe();
        });
        return unsubscribe;
    }, [found, queryClient]);
    const [engine] = useState(() => (found.offline ? fakeOfflineEngine(READY_FOLDER) : null));
    const engineSet = useGalleryOfflineEngineSet();
    useEffect(() => {
        if (!engine) return undefined;
        setGalleryOfflineEngine(engine.native);
        return () => setGalleryOfflineEngine(null);
    }, [engine]);
    if (engine && !engineSet) return null;
    return (
        <QueryClientProvider client={queryClient}>
            <GaiaClientProvider client={client}>
                <UIProvider>
                    <Body scene={found} />
                </UIProvider>
            </GaiaClientProvider>
        </QueryClientProvider>
    );
}

/** The notification center, connection banners, setup-gate notice and alert settings on a fake PC; `?state=<name>` (see NOTIFICATION_SCENES), `&lang=ar` for another language. */
export default function NotificationsGalleryRoute() {
    const { state = 'mixed', lang } = useLocalSearchParams<{ state?: string; lang?: string }>();
    const locale = useLocaleStore((s) => s.locale);
    useEffect(() => {
        if (!lang || !devGalleryEnabled()) return;
        const before = useLocaleStore.getState().locale;
        useLocaleStore.setState({ locale: lang });
        return () => useLocaleStore.setState({ locale: before });
    }, [lang]);
    if (!devGalleryEnabled()) return <Redirect href="/" />;
    const found = NOTIFICATION_SCENES[state];
    if (!found) {
        return (
            <UIProvider>
                <Screen scroll>
                    <Stack gap="sm" padding="lg">
                        <Text role="title">{`No notifications scene "${state}"`}</Text>
                        {Object.keys(NOTIFICATION_SCENES).map((key) => <Text key={key}>{key}</Text>)}
                    </Stack>
                </Screen>
            </UIProvider>
        );
    }
    return <KeyedScene sceneKey={`${state}|${locale ?? ''}`} scene={NotificationsView} props={{ found }} />;
}
