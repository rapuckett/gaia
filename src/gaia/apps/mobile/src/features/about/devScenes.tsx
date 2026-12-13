// Copyright(C) 2026 Advanced Micro Devices, Inc. All rights reserved.
// SPDX-License-Identifier: MIT

import { useEffect, useState } from 'react';

import { setGalleryOfflineEngine, useGalleryOfflineEngineSet } from '@/features/offline/offlineStore';
import { fakeOfflineEngine, READY_FOLDER } from '@/test-support/fakeOfflineEngine';
import { UIProvider } from '@/ui';

import { LicenseDetailScreen } from './LicenseDetailScreen';
import { LicensesScreen } from './LicensesScreen';
import { noticeId } from './notices';

export interface LicensesScene {
    view: 'list' | 'detail';
    /** The detail view's package id. */
    id?: string;
    /** The text in the search field. */
    query?: string;
    /** A build that links the offline engine, so the native libraries are listed. */
    native?: boolean;
}

/** `/dev/licenses?state=<name>`: the Open source licenses screens, with the offline engine faked present for the native scenes. */
export const LICENSES_SCENES: Record<string, LicensesScene> = {
    list: { view: 'list' },
    'list-native': { view: 'list', native: true },
    search: { view: 'list', query: 'react-native' },
    'search-none': { view: 'list', query: 'zzzz' },
    'detail-mit': { view: 'detail', id: noticeId('zustand', '5.1.0') },
    'detail-apache': { view: 'detail', id: noticeId('TensorFold', 'dfc9e456c'), native: true },
    'detail-llama': { view: 'detail', id: noticeId('llama.cpp', 'b13171'), native: true },
};

export function LicensesSceneView({ scene }: { scene: LicensesScene }) {
    const [fake] = useState(() => fakeOfflineEngine(READY_FOLDER));
    const seeded = useGalleryOfflineEngineSet();
    useEffect(() => {
        if (!scene.native) return undefined;
        setGalleryOfflineEngine(fake.native);
        return () => setGalleryOfflineEngine(null);
    }, [fake, scene.native]);
    if (scene.native && !seeded) return null;
    return (
        <UIProvider>
            {scene.view === 'list' ? <LicensesScreen initialQuery={scene.query} onBack={() => undefined} /> : <LicenseDetailScreen id={scene.id ?? ''} onBack={() => undefined} />}
        </UIProvider>
    );
}
