// Copyright(C) 2026 Advanced Micro Devices, Inc. All rights reserved.
// SPDX-License-Identifier: MIT

import { Redirect, useLocalSearchParams } from 'expo-router';

import { devGalleryEnabled } from '@/features/dev/devGallery';
import { SPEECH_SCENE_NAMES, SpeechSceneIndex, SpeechSceneView, type SpeechSceneName } from '@/features/voice/speechScenes';

/** On-device speech that can't run (dictation and voice mode, per reason) and voice mode with no PC; `?state=<name>` (see SPEECH_SCENES). */
export default function VoiceSpeechGalleryRoute() {
    const { state = 'dictation-language-ios' } = useLocalSearchParams<{ state?: string }>();
    if (!devGalleryEnabled()) return <Redirect href="/" />;
    const name = SPEECH_SCENE_NAMES.find((s) => s === state);
    if (!name) return <SpeechSceneIndex state={state} />;
    return <SpeechSceneView key={name} name={name as SpeechSceneName} />;
}
