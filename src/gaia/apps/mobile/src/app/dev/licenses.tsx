// Copyright(C) 2026 Advanced Micro Devices, Inc. All rights reserved.
// SPDX-License-Identifier: MIT

import { Redirect, useLocalSearchParams } from 'expo-router';

import { LICENSES_SCENES, LicensesSceneView } from '@/features/about/devScenes';
import { devGalleryEnabled } from '@/features/dev/devGallery';
import { KeyedScene } from '@/features/dev/KeyedScene';
import { Screen, Stack, Text, UIProvider } from '@/ui';

/** The Open source licenses screens; `?state=<name>` (see LICENSES_SCENES). */
export default function LicensesGalleryRoute() {
    const { state = 'list' } = useLocalSearchParams<{ state?: string }>();
    if (!devGalleryEnabled()) return <Redirect href="/" />;
    const scene = LICENSES_SCENES[state];
    if (!scene) {
        return (
            <UIProvider>
                <Screen scroll>
                    <Stack gap="sm" padding="lg">
                        <Text role="title">{`No licenses scene "${state}"`}</Text>
                        {Object.keys(LICENSES_SCENES).map((key) => <Text key={key}>{key}</Text>)}
                    </Stack>
                </Screen>
            </UIProvider>
        );
    }
    return <KeyedScene sceneKey={state} scene={LicensesSceneView} props={{ scene }} />;
}
