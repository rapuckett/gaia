// Copyright(C) 2026 Advanced Micro Devices, Inc. All rights reserved.
// SPDX-License-Identifier: MIT

import { Redirect, useLocalSearchParams } from 'expo-router';

import { devGalleryEnabled } from '@/features/dev/devGallery';
import { KeyedScene } from '@/features/dev/KeyedScene';
import { UNREACHABLE_SCENES, UnreachableSceneView, type UnreachableScene } from '@/features/unreachable/devScenes';
import { Screen, Stack, Text, UIProvider } from '@/ui';

/** The warning sign for a PC that can't be reached; `?state=<name>` (see UNREACHABLE_SCENES). */
export default function UnreachableGalleryRoute() {
    const { state = 'chat' } = useLocalSearchParams<{ state?: string }>();
    if (!devGalleryEnabled()) return <Redirect href="/" />;
    const scene = (UNREACHABLE_SCENES as Record<string, UnreachableScene>)[state];
    if (scene) return <KeyedScene sceneKey={state} scene={UnreachableSceneView} props={{ scene }} />;
    return (
        <UIProvider>
            <Screen scroll>
                <Stack gap="sm" padding="lg">
                    <Text role="title">{`No unreachable scene "${state}"`}</Text>
                    {Object.keys(UNREACHABLE_SCENES).map((key) => (
                        <Text key={key}>{key}</Text>
                    ))}
                </Stack>
            </Screen>
        </UIProvider>
    );
}
