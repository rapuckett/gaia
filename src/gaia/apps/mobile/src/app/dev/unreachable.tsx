// Copyright(C) 2026 Advanced Micro Devices, Inc. All rights reserved.
// SPDX-License-Identifier: MIT

import { Redirect, useLocalSearchParams } from 'expo-router';

import { devGalleryEnabled } from '@/features/dev/devGallery';
import { KeyedScene } from '@/features/dev/KeyedScene';
import { PAGE_SCENES, PageScene } from '@/features/unreachable/pageScene';
import { UNREACHABLE_SCENES, UnreachableSceneView, type UnreachableScene } from '@/features/unreachable/devScenes';
import { Screen, Stack, Text, UIProvider } from '@/ui';

/** The warning sign for a PC that can't be reached; `?state=<name>` (see UNREACHABLE_SCENES), `?page=<name>` (see PAGE_SCENES). */
export default function UnreachableGalleryRoute() {
    const { state = 'chat', page, away } = useLocalSearchParams<{ state?: string; page?: string; away?: string }>();
    if (!devGalleryEnabled()) return <Redirect href="/" />;
    if (page && PAGE_SCENES[page]) return <KeyedScene sceneKey={`${page}${away ?? ''}`} scene={PageScene} props={{ page, away: away === '1' }} />;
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
