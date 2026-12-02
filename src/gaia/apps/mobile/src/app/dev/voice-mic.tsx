// Copyright(C) 2026 Advanced Micro Devices, Inc. All rights reserved.
// SPDX-License-Identifier: MIT

import { Redirect, useLocalSearchParams } from 'expo-router';

import { devGalleryEnabled } from '@/features/dev/devGallery';
import { MIC_SCENES, MicSceneView, type MicScene } from '@/features/voice/devScenes';

/** The microphone explainer and denied card; `explainer-ios|explainer-android|denied-ios|denied-android|can-ask-again-android|blocked-live`. */
export default function VoiceMicGalleryRoute() {
    const { state = 'explainer-ios' } = useLocalSearchParams<{ state?: string }>();
    if (!devGalleryEnabled()) return <Redirect href="/" />;
    const scene = MIC_SCENES.find((s) => s === state) ?? 'explainer-ios';
    return <MicSceneView key={scene} scene={scene as MicScene} />;
}
