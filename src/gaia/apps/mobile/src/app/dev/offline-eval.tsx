// Copyright(C) 2026 Advanced Micro Devices, Inc. All rights reserved.
// SPDX-License-Identifier: MIT

import { Redirect, useLocalSearchParams } from 'expo-router';

import { devGalleryEnabled } from '@/features/dev/devGallery';
import { KeyedScene } from '@/features/dev/KeyedScene';
import { OFFLINE_EVAL_SCENES, OfflineEvalSceneView } from '@/features/offline/eval/devScenes';
import { Screen, Stack, Text, UIProvider } from '@/ui';

/** The offline eval runner on the fake engine; `?state=<name>` (see OFFLINE_EVAL_SCENES). */
export default function OfflineEvalGalleryRoute() {
    const { state = 'before' } = useLocalSearchParams<{ state?: string }>();
    if (!devGalleryEnabled()) return <Redirect href="/" />;
    const scene = OFFLINE_EVAL_SCENES[state];
    if (!scene) {
        return (
            <UIProvider>
                <Screen scroll>
                    <Stack gap="sm" padding="lg">
                        <Text role="title">{`No offline eval scene "${state}"`}</Text>
                        {Object.keys(OFFLINE_EVAL_SCENES).map((key) => <Text key={key}>{key}</Text>)}
                    </Stack>
                </Screen>
            </UIProvider>
        );
    }
    return <KeyedScene sceneKey={state} scene={OfflineEvalSceneView} props={{ scene }} />;
}
