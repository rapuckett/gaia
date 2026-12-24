// Copyright(C) 2026 Advanced Micro Devices, Inc. All rights reserved.
// SPDX-License-Identifier: MIT

// First, so every size read sees the web gallery's ?fontScale= (dev builds on web only).
import '@/features/dev/webFontScale';
import { focusManager, QueryClient } from '@tanstack/react-query';
import { usePathname } from 'expo-router';
import { useEffect, useMemo, useState, type ReactNode } from 'react';
import { AppState, Platform } from 'react-native';

import { createHttpClient } from '@/api/http';
import { shouldRetryQuery } from '@/data/queryRetry';
import { AppErrorBoundary } from '@/features/errors/AppErrorBoundary';
import { ChatAlertFeed } from '@/features/banners/ChatAlertFeed';
import { AppBanner } from '@/features/banners/AppBanner';
import { AppSession } from '@/features/demo/AppSession';
import { DemoPill } from '@/features/demo/DemoPill';
import { ModelNeededHost } from '@/features/model';
import { WhatsNewHost } from '@/features/whatsnew';
import { AppPolls } from '@/features/notifications/AppPolls';
import { NotificationFeed } from '@/features/notifications';
import { followOfflineDownloads, runOfflineSmokeIfAsked } from '@/features/offline';
import { AppNavigator } from '@/features/nav/AppNavigator';
import { RoutingEffects } from '@/features/nav/RoutingEffects';
import { useQuickActionItems } from '@/features/nav/quickActions';
import { INITIAL_ROUTE } from '@/features/nav/navigation';
import { sweepTempFiles } from '@/features/files/shareTemp';
import { installPinnedPairing, PairingGate, useDropPcDataOnChange } from '@/features/pairing';
import { PushHost } from '@/features/push/PushHost';
import { installPush } from '@/features/push/pushService';
import { SetupGate } from '@/features/setup/SetupGate';
import { LanguageSwitchHost } from '@/features/language/LanguageSwitchCover';
import { useDirection, useLocaleCode } from '@/i18n/useT';
import { applyDirection } from '@/platform/direction';
import { checkSystemLanguage } from '@/state/systemLanguage';
import { platformFetch } from '@/platform/fetch';
import { preloadFonts } from '@/platform/preloadFonts';
import { useConnectionStore } from '@/state/connection';
import { useInDemo } from '@/state/demo';
import { useLocaleStore } from '@/state/locale';
import { removeRetiredKeys } from '@/state/retiredKeys';
import { CalmFailures, HeaderTagProvider, ScreenBannerProvider, UIProvider } from '@/ui';

// Before the first render, so the pairing screens and the saved PC use the pinned transport.
installPinnedPairing();
installPush();
preloadFonts();
void removeRetiredKeys();

// Files a crash or a kill left in the cache (shared images, opened PC files, played audio).
if (Platform.OS !== 'web') {
    try {
        sweepTempFiles();
    } catch (error) {
        console.error('Clearing leftover temporary files failed', error);
    }
}

// A chat opened cold (deep link, notification) has the home screen beneath it.
export const unstable_settings = { anchor: INITIAL_ROUTE };

// Only the root gate gets the route, so a navigation re-renders it alone; dev scenes that show the gate render their own.
function RootSetupGate({ children }: { children: ReactNode }) {
    return <SetupGate route={usePathname()}>{children}</SetupGate>;
}

const DEMO_TAG = <DemoPill />;

export default function RootLayout() {
    const [queryClient] = useState(() => new QueryClient({ defaultOptions: { queries: { retry: shouldRetryQuery } } }));
    const dir = useDirection();
    const lang = useLocaleCode();
    const connection = useConnectionStore((s) => s.connection);
    const demo = useInDemo();
    const client = useMemo(
        () => (connection ? createHttpClient({ ...connection, fetch: platformFetch }) : null),
        [connection],
    );

    // A no-op unless an offline-engine build was launched with -GaiaOfflineSmoke (the simulator smoke run).
    useEffect(() => {
        void runOfflineSmokeIfAsked();
    }, []);

    // An offline model download is followed from launch, not from its screen, so its stalls and end are never missed.
    useEffect(() => {
        followOfflineDownloads();
    }, []);

    // Coming back to the foreground re-reads what's stale, such as the PC's status.
    useEffect(() => {
        const sub = AppState.addEventListener('change', (state) => focusManager.setFocused(state === 'active'));
        return () => sub.remove();
    }, []);

    const localeLoaded = useLocaleStore((s) => s.hydrated);
    const picked = useLocaleStore((s) => s.locale !== null);
    useQuickActionItems(localeLoaded ? lang : null);

    // Before the saved pick loads, dir is the phone's and would overwrite the pick's flags.
    useEffect(() => {
        if (localeLoaded) applyDirection(dir, lang, picked);
    }, [dir, lang, picked, localeLoaded]);

    // Android's per-app language can change under the running app; the layout only follows after a restart.
    useEffect(() => {
        if (!localeLoaded) return;
        void checkSystemLanguage();
        const sub = AppState.addEventListener('change', (state) => {
            if (state === 'active') void checkSystemLanguage();
        });
        return () => sub.remove();
    }, [localeLoaded]);

    if (!localeLoaded) return null;

    return (
        <AppSession client={client} queries={queryClient}>
            <PcDataReset />
            <HeaderTagProvider tag={demo ? DEMO_TAG : null}>
            <CalmFailures on={demo}>
            <UIProvider>
                <AppErrorBoundary variant="window">
                <ScreenBannerProvider banner={<AppBanner />}>
                    <PairingGate>
                    <RootSetupGate>
                        <RoutingEffects />
                        <NotificationFeed />
                        <AppPolls />
                        <ChatAlertFeed />
                        {demo ? null : <PushHost />}
                        <AppNavigator />
                        <ModelNeededHost />
                        <WhatsNewHost />
                    </RootSetupGate>
                    </PairingGate>
                    <LanguageSwitchHost />
                </ScreenBannerProvider>
                </AppErrorBoundary>
            </UIProvider>
            </CalmFailures>
            </HeaderTagProvider>
        </AppSession>
    );
}

/** Drops what one PC sent once the app talks to another, whatever changed it. */
function PcDataReset() {
    useDropPcDataOnChange();
    return null;
}
