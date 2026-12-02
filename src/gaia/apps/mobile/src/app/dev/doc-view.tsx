// Copyright(C) 2026 Advanced Micro Devices, Inc. All rights reserved.
// SPDX-License-Identifier: MIT

import { Redirect, useLocalSearchParams } from 'expo-router';

import { DOC_SCENES, DocumentScenes } from '@/features/chat/documents/DocumentScenes';
import { devGalleryEnabled } from '@/features/dev/devGallery';
import { KeyedScene } from '@/features/dev/KeyedScene';

/** The documents GAIA writes on a fake PC; `?state=cards|ready|ready-text|long-name|empty|writing|stopped|deleted|loading|error-large|error-gone|error-other`. */
export default function DocViewGalleryRoute() {
    const { state } = useLocalSearchParams<{ state?: string }>();
    if (!devGalleryEnabled()) return <Redirect href="/" />;
    const picked = DOC_SCENES.find((s) => s === state) ?? 'ready';
    return <KeyedScene sceneKey={picked} scene={DocumentScenes} props={{ state: picked }} />;
}
