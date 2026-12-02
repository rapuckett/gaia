// Copyright(C) 2026 Advanced Micro Devices, Inc. All rights reserved.
// SPDX-License-Identifier: MIT

import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { Redirect, useLocalSearchParams, useRouter } from 'expo-router';
import { useState } from 'react';

import { GaiaClientProvider } from '@/data';
import { devGalleryEnabled } from '@/features/dev/devGallery';
import { KeyedScene } from '@/features/dev/KeyedScene';
import { UsageScreen } from '@/features/usage';
import { USAGE_SCENES, usageSceneClient, type UsageScene } from '@/features/usage/devScenes';
import { ScreenBannerProvider, UIProvider } from '@/ui';

function UsageView({ scene }: { scene: UsageScene }) {
    const router = useRouter();
    const [queryClient] = useState(() => new QueryClient({ defaultOptions: { queries: { retry: false } } }));
    const [client] = useState(() => usageSceneClient(scene));
    return (
        <QueryClientProvider client={queryClient}>
            <GaiaClientProvider client={client}>
                <UIProvider>
                    <ScreenBannerProvider banner={null}>
                        <UsageScreen onBack={() => router.replace('/')} />
                    </ScreenBannerProvider>
                </UIProvider>
            </GaiaClientProvider>
        </QueryClientProvider>
    );
}

/** The Usage screen on a fake PC; `?scene=data|mix|reuse-unknown|empty|loading|error`. */
export default function UsageGalleryRoute() {
    const { scene = 'data' } = useLocalSearchParams<{ scene?: string }>();
    if (!devGalleryEnabled()) return <Redirect href="/" />;
    const found = USAGE_SCENES[scene] ?? USAGE_SCENES.data!;
    return <KeyedScene sceneKey={scene} scene={UsageView} props={{ scene: found }} />;
}
