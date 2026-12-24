// Copyright(C) 2026 Advanced Micro Devices, Inc. All rights reserved.
// SPDX-License-Identifier: MIT

import { Redirect, useLocalSearchParams, useRouter, type Href } from 'expo-router';
import { useEffect } from 'react';

import { devGalleryEnabled } from '@/features/dev/devGallery';
import { LeaveDemoSheet } from '@/features/demo/DemoPill';
import { useConnectionStore } from '@/state/connection';
import { beginDemo, useInDemo } from '@/state/demo';
import { Screen, Spinner } from '@/ui';

/** Starts the real demo in the gallery, which may have a seeded connection, and opens `?to=<path>` in it; `?sheet=about|leave` shows the pill's sheet alone, outside it. */
export default function DemoGalleryRoute() {
    const { to = '/chat/demo-garden', sheet } = useLocalSearchParams<{ to?: string; sheet?: string }>();
    const router = useRouter();
    const demo = useInDemo();
    const allowed = devGalleryEnabled();
    useEffect(() => {
        if (!allowed || sheet) return;
        if (demo) {
            // After the launch, which goes to the last chat. Not cleared: that move unmounts this scene.
            setTimeout(() => router.replace(to as Href), 600);
            return;
        }
        useConnectionStore.setState({ connection: null });
        beginDemo();
    }, [allowed, demo, router, sheet, to]);
    if (!allowed) return <Redirect href="/" />;
    if (sheet) {
        return (
            <Screen banner={null}>
                <LeaveDemoSheet open onClose={() => undefined} start={sheet === 'leave' ? 'leave' : 'about'} pairNext />
            </Screen>
        );
    }
    return (
        <Screen banner={null}>
            <Spinner />
        </Screen>
    );
}
