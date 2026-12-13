// Copyright(C) 2026 Advanced Micro Devices, Inc. All rights reserved.
// SPDX-License-Identifier: MIT

import { Redirect, useLocalSearchParams } from 'expo-router';

import { devGalleryEnabled } from '@/features/dev/devGallery';
import { DICTATION_SCENES, DictationSceneView } from '@/features/voice/dictationScenes';
import { Screen, Stack, Text, UIProvider } from '@/ui';

/** The composer's mic button against a scripted engine; `idle|listening|no-pc|error|limit`; any other name lists these. Every state but `idle` presses the mic itself. */
export default function VoiceDictationGalleryRoute() {
    const { state = 'idle' } = useLocalSearchParams<{ state?: string }>();
    if (!devGalleryEnabled()) return <Redirect href="/" />;
    const scene = DICTATION_SCENES.find((s) => s === state);
    if (!scene) {
        return (
            <UIProvider>
                <Screen scroll>
                    <Stack gap="sm" padding="lg">
                        <Text role="title">{`No dictation scene "${state}"`}</Text>
                        {DICTATION_SCENES.map((n) => (
                            <Text key={n}>{n}</Text>
                        ))}
                    </Stack>
                </Screen>
            </UIProvider>
        );
    }
    return <DictationSceneView key={scene} scene={scene} />;
}
