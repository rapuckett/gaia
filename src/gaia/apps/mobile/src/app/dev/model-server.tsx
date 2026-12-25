// Copyright(C) 2026 Advanced Micro Devices, Inc. All rights reserved.
// SPDX-License-Identifier: MIT

import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { Redirect, useLocalSearchParams } from 'expo-router';
import { useEffect, useState } from 'react';

import { GaiaClientProvider } from '@/data';
import { FlagshipAgentBanner } from '@/features/banners/FlagshipAgentBanner';
import { ResourceStripSlot } from '@/features/chat/header/ResourceStripSlot';
import { AllowedList } from '@/features/cloud-consent/AllowedProviders';
import { ConsentSheet } from '@/features/cloud-consent/CloudConsentHost';
import { devGalleryEnabled } from '@/features/dev/devGallery';
import { KeyedScene } from '@/features/dev/KeyedScene';
import { useT } from '@/i18n/useT';
import { AppErrorBoundary } from '@/features/errors/AppErrorBoundary';
import { NeedPrompt } from '@/features/model/ModelNeededHost';
import { ModelRestoreNotice } from '@/features/model/ModelRestoreNotice';
import { RetiredModelNotice } from '@/features/model/RetiredModelNotice';
import { ModelServerDownNotice } from '@/features/model/ModelServerDownNotice';
import { ModelStatusSheet } from '@/features/model/ModelStatusSheet';
import { MODEL_SCENES, modelSceneClient, type ModelScene } from '@/features/model/devScenes';
import { WhatsNewSheet } from '@/features/whatsnew';
import { loadCloudConsent, useCloudConsentStore } from '@/state/cloudConsent';
import { useLocaleStore } from '@/state/locale';
import { Screen, ScreenBannerProvider, Stack, Text, UIProvider, useAppearance } from '@/ui';

const noop = () => undefined;

function Boom(): never {
    throw new Error('Dev gallery: a render error.');
}

/** Seeds the list in memory, under a PC key no real PC has. */
function AllowedScene({ allowed }: { allowed: Record<string, string> }) {
    useEffect(() => {
        void loadCloudConsent().then(() => useCloudConsentStore.setState({ allowed: { gallery: allowed } }));
    }, [allowed]);
    return (
        <Stack padding="lg">
            <AllowedList pc="gallery" />
        </Stack>
    );
}

function Body({ scene }: { scene: ModelScene }) {
    const t = useT();
    useState(() => {
        if (scene.view === 'resources') useAppearance.setState({ showResources: true });
    });
    switch (scene.view) {
        case 'sheet':
            return <ModelStatusSheet open onClose={noop} onOpenSettings={noop} initial={scene.sheet} />;
        case 'consent':
            return scene.consent ? <ConsentSheet ask={scene.consent} onAnswer={noop} /> : null;
        case 'allowed':
            return scene.allowed ? <AllowedScene allowed={scene.allowed} /> : null;
        case 'need':
            return scene.need ? <NeedPrompt need={scene.need} initial={scene.needInitial} /> : null;
        case 'down':
            return (
                <Stack padding="lg">
                    <ModelServerDownNotice
                        initialAsked={scene.downAsked}
                        initialSwitched={scene.downSwitch === 'done'}
                        autoSwitch={scene.downSwitch === 'press' || scene.downSwitch === 'never'}
                    />
                </Stack>
            );
        case 'resources':
            // The app shows the strip under the chat header; the stub header gives it the same offset.
            return (
                <>
                    <Stack paddingX="lg" paddingY="sm">
                        <Text role="title" weight="semibold" numberOfLines={1}>
                            {t('chat.label')}
                        </Text>
                    </Stack>
                    <ResourceStripSlot />
                </>
            );
        case 'whatsnew':
            return scene.whatsNew ? <WhatsNewSheet list={scene.whatsNew} onClose={noop} /> : null;
        case 'agent':
            return (
                <Stack padding="lg">
                    <FlagshipAgentBanner initialState={scene.agentState} />
                </Stack>
            );
        case 'restore':
            return (
                <Stack padding="lg">
                    <ModelRestoreNotice onPick={noop} holdOk />
                    <RetiredModelNotice />
                </Stack>
            );
        case 'error':
            return (
                <AppErrorBoundary variant={scene.errorVariant}>
                    <Boom />
                </AppErrorBoundary>
            );
    }
}

function ModelServerView({ found, lang }: { found: ModelScene; lang?: string }) {
    useEffect(() => {
        if (!lang) return;
        const before = useLocaleStore.getState().locale;
        useLocaleStore.setState({ locale: lang });
        return () => useLocaleStore.setState({ locale: before });
    }, [lang]);
    const [queryClient] = useState(() => new QueryClient({ defaultOptions: { queries: { retry: false } } }));
    const [client] = useState(() => modelSceneClient(found));
    return (
        <QueryClientProvider client={queryClient}>
            <GaiaClientProvider client={client}>
                <UIProvider>
                    <ScreenBannerProvider banner={null}>
                        <Screen scroll>
                            <Body scene={found} />
                        </Screen>
                    </ScreenBannerProvider>
                </UIProvider>
            </GaiaClientProvider>
        </QueryClientProvider>
    );
}

/** Model status, server-down, resource, agent and error states on a fake PC; `?state=<name>` (see MODEL_SCENES), `&lang=ar` for another language. */
export default function ModelServerGalleryRoute() {
    const { state = 'sheet-loaded', lang } = useLocalSearchParams<{ state?: string; lang?: string }>();
    if (!devGalleryEnabled()) return <Redirect href="/" />;
    const found = MODEL_SCENES[state];
    if (!found) {
        return (
            <UIProvider>
                <Screen scroll>
                    <Stack gap="sm" padding="lg">
                        <Text role="title">{`No model-server scene "${state}"`}</Text>
                        {Object.keys(MODEL_SCENES).map((key) => <Text key={key}>{key}</Text>)}
                    </Stack>
                </Screen>
            </UIProvider>
        );
    }
    return <KeyedScene sceneKey={`${state}/${lang ?? ''}`} scene={ModelServerView} props={{ found, lang }} />;
}
