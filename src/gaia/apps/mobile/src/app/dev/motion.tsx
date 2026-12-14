// Copyright(C) 2026 Advanced Micro Devices, Inc. All rights reserved.
// SPDX-License-Identifier: MIT

import { Redirect, useLocalSearchParams } from 'expo-router';

import { devGalleryEnabled } from '@/features/dev/devGallery';
import { UIProvider } from '@/ui';
import { MotionGallery } from '@/ui/gallery/MotionGallery';

/** `?state=hidden` starts with everything hidden. */
export default function MotionGalleryRoute() {
    const { state } = useLocalSearchParams<{ state?: string }>();
    if (!devGalleryEnabled()) return <Redirect href="/" />;
    return (
        <UIProvider>
            <MotionGallery initial={state !== 'hidden'} />
        </UIProvider>
    );
}
