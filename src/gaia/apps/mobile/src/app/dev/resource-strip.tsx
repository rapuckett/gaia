// Copyright(C) 2026 Advanced Micro Devices, Inc. All rights reserved.
// SPDX-License-Identifier: MIT

import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { Redirect, useLocalSearchParams } from 'expo-router';
import { useState } from 'react';

import { GaiaClientProvider } from '@/data';
import { ResourceStrip } from '@/features/chat/header/ResourceStrip';
import { useResourceChoices } from '@/features/chat/header/resourceChoices';
import { RESOURCE_SCENES, resourceSceneClient, sceneChoices, type ResourceScene } from '@/features/chat/header/resourceScenes';
import { devGalleryEnabled } from '@/features/dev/devGallery';
import { KeyedScene } from '@/features/dev/KeyedScene';
import { Screen, ScreenBannerProvider, Stack, Text, UIProvider, useAppearance } from '@/ui';

const noop = () => undefined;

function ResourceStripView({ found }: { found: ResourceScene }) {
    const [queryClient] = useState(() => new QueryClient({ defaultOptions: { queries: { retry: false } } }));
    const [client] = useState(() => resourceSceneClient(found));
    useState(() => {
        useAppearance.setState({ showResources: true });
        useResourceChoices.setState(sceneChoices(found));
    });
    return (
        <QueryClientProvider client={queryClient}>
            <GaiaClientProvider client={client}>
                <UIProvider>
                    <ScreenBannerProvider banner={null}>
                        <Screen scroll>
                            <ResourceStrip sessionId="chat-1" onClose={noop} initial={found.initial} />
                        </Screen>
                    </ScreenBannerProvider>
                </UIProvider>
            </GaiaClientProvider>
        </QueryClientProvider>
    );
}

/** The resource strip on a fake PC; `?state=<name>` (see RESOURCE_SCENES). */
export default function ResourceStripGalleryRoute() {
    const { state = 'all' } = useLocalSearchParams<{ state?: string }>();
    if (!devGalleryEnabled()) return <Redirect href="/" />;
    const found = RESOURCE_SCENES[state];
    if (!found) {
        return (
            <UIProvider>
                <Screen scroll>
                    <Stack gap="sm" padding="lg">
                        <Text role="title">{`No resource-strip scene "${state}"`}</Text>
                        {Object.keys(RESOURCE_SCENES).map((key) => <Text key={key}>{key}</Text>)}
                    </Stack>
                </Screen>
            </UIProvider>
        );
    }
    return <KeyedScene sceneKey={state} scene={ResourceStripView} props={{ found }} />;
}
