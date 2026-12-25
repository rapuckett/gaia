// Copyright(C) 2026 Advanced Micro Devices, Inc. All rights reserved.
// SPDX-License-Identifier: MIT

import { Redirect, router, useLocalSearchParams, type Href } from 'expo-router';
import { useEffect } from 'react';

import { devGalleryEnabled } from '@/features/dev/devGallery';
import { LeaveDemoSheet } from '@/features/demo/DemoPill';
import { useConnectionStore } from '@/state/connection';
import { beginDemo, useDemoStore } from '@/state/demo';
import { Screen, Spinner } from '@/ui';

/** Long enough for the launch, which goes to the last chat. */
const AFTER_LAUNCH_MS = 1_500;

/** Starting the demo remounts the app at its first screen, without this scene, so the move to `to` can't belong to it. */
function openInDemo(to: string): void {
    const stop = useDemoStore.subscribe(({ phase }) => {
        if (phase === 'entering') return;
        stop();
        if (phase === 'on') setTimeout(() => router.replace(to as Href), AFTER_LAUNCH_MS);
    });
    beginDemo();
}

/** Starts the real demo in the gallery, which may have a seeded connection, and opens `?to=<path>` in it; `?sheet=about|leave` shows the pill's sheet alone, outside it. */
export default function DemoGalleryRoute() {
    const { to = '/chat/demo-garden', sheet } = useLocalSearchParams<{ to?: string; sheet?: string }>();
    const allowed = devGalleryEnabled();
    useEffect(() => {
        if (!allowed || sheet) return;
        if (useDemoStore.getState().phase === 'on') {
            router.replace(to as Href);
            return;
        }
        useConnectionStore.setState({ connection: null });
        openInDemo(to);
    }, [allowed, sheet, to]);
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
