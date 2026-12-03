// Copyright(C) 2026 Advanced Micro Devices, Inc. All rights reserved.
// SPDX-License-Identifier: MIT

import { Redirect, useLocalSearchParams } from 'expo-router';

import { devGalleryEnabled } from '@/features/dev/devGallery';
import { DICTATION_SCENES, DictationSceneView, type DictationScene } from '@/features/voice/dictationScenes';

/** The composer's mic button against a scripted engine; `idle|listening|interrupted|needs-pc|error|limit`. Every state but `idle` presses the mic itself. */
export default function VoiceDictationGalleryRoute() {
    const { state = 'idle' } = useLocalSearchParams<{ state?: string }>();
    if (!devGalleryEnabled()) return <Redirect href="/" />;
    const scene = DICTATION_SCENES.find((s) => s === state) ?? 'idle';
    return <DictationSceneView key={scene} scene={scene as DictationScene} />;
}
