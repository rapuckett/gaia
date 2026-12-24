// Copyright(C) 2026 Advanced Micro Devices, Inc. All rights reserved.
// SPDX-License-Identifier: MIT

import { Redirect, useLocalSearchParams } from 'expo-router';
import { useEffect } from 'react';

import { devGalleryEnabled } from '@/features/dev/devGallery';
import { KeyedScene } from '@/features/dev/KeyedScene';
import { OFFLINE_SCENES, OfflineSceneView } from '@/features/offline/devScenes';
import { useLocaleStore } from '@/state/locale';
import { Screen, Stack, Text, UIProvider } from '@/ui';

/** The offline screens on the fake engine; `?state=<name>` (see OFFLINE_SCENES), `&lang=<code>`. */
export default function OfflineGalleryRoute() {
    const { state = 'empty-no-model', lang } = useLocalSearchParams<{ state?: string; lang?: string }>();
    useEffect(() => {
        if (!lang) return undefined;
        const before = useLocaleStore.getState().locale;
        useLocaleStore.setState({ locale: lang });
        return () => useLocaleStore.setState({ locale: before });
    }, [lang]);
    if (!devGalleryEnabled()) return <Redirect href="/" />;
    const scene = OFFLINE_SCENES[state];
    if (!scene) {
        return (
            <UIProvider>
                <Screen scroll>
                    <Stack gap="sm" padding="lg">
                        <Text role="title">{`No offline scene "${state}"`}</Text>
                        {Object.keys(OFFLINE_SCENES).map((key) => <Text key={key}>{key}</Text>)}
                    </Stack>
                </Screen>
            </UIProvider>
        );
    }
    return <KeyedScene sceneKey={state} scene={OfflineSceneView} props={{ scene }} />;
}
