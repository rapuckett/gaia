// Copyright(C) 2026 Advanced Micro Devices, Inc. All rights reserved.
// SPDX-License-Identifier: MIT

import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { Redirect, useLocalSearchParams, useRouter } from 'expo-router';
import { useState } from 'react';

import { GaiaClientProvider } from '@/data';
import { devGalleryEnabled } from '@/features/dev/devGallery';
import { KeyedScene } from '@/features/dev/KeyedScene';
import { FilePreviewScreen } from '@/features/files';
import { FILE_PREVIEW_PATH, filePreviewScene, type FilePreviewScene } from '@/features/files/devScenes';
import { ScreenBannerProvider, UIProvider } from '@/ui';

const SCENES = Object.keys(FILE_PREVIEW_PATH) as FilePreviewScene[];

function FilePreviewView({ picked }: { picked: FilePreviewScene }) {
    const router = useRouter();
    const [queryClient] = useState(() => new QueryClient({ defaultOptions: { queries: { retry: false } } }));
    const [client] = useState(() => filePreviewScene(picked));
    const [target] = useState(() => ({ kind: 'path' as const, path: FILE_PREVIEW_PATH[picked], sessionId: 'chat-1' }));
    return (
        <QueryClientProvider client={queryClient}>
            <GaiaClientProvider client={client}>
                <UIProvider>
                    <ScreenBannerProvider banner={null}>
                        <FilePreviewScreen target={target} onClose={() => router.replace('/')} />
                    </ScreenBannerProvider>
                </UIProvider>
            </GaiaClientProvider>
        </QueryClientProvider>
    );
}

/** The file preview screen on a fake PC; `?scene=loading|text|table|binary|empty|refused`. */
export default function FilePreviewGalleryRoute() {
    const { scene } = useLocalSearchParams<{ scene?: string }>();
    if (!devGalleryEnabled()) return <Redirect href="/" />;
    const picked = SCENES.find((s) => s === scene) ?? 'text';
    return <KeyedScene sceneKey={picked} scene={FilePreviewView} props={{ picked }} />;
}
