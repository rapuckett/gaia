// Copyright(C) 2026 Advanced Micro Devices, Inc. All rights reserved.
// SPDX-License-Identifier: MIT

import { useEffect, useState } from 'react';

import { useT } from '@/i18n/useT';
import { Notice, Screen, SheetScope, Stack, UIProvider } from '@/ui';
import { downloadState, fakeOfflineEngine, READY_FOLDER } from '@/test-support/fakeOfflineEngine';

import type { OfflineDownloadState } from '../../../optional-modules/gaia-offline-engine';
import { OfflineChatScreen } from './OfflineChatScreen';
import { setGalleryOfflineEngine, useGalleryOfflineEngineSet, useOfflineStore } from './offlineStore';
import { useOfflineUnreachableLine } from './OfflineUnreachable';

export interface OfflineScene {
    view: 'screen' | 'unreachable';
    download: OfflineDownloadState;
    /** Free bytes on the phone; 87.3 GB unless the scene is about space. */
    free?: number;
    /** Seconds left, as the store says it after a minute of steady speed. */
    eta?: number;
    /** Loads the model and streams a reply. */
    chat?: boolean;
    ask?: 'cancel';
}

const FREE = 87_300_000_000;
const PART = 12_400_000_000;

/** `/dev/offline?state=<name>`: the offline screens on the fake engine, which a web export can render. */
export const OFFLINE_SCENES: Record<string, OfflineScene> = {
    'empty-no-model': { view: 'screen', download: downloadState('none') },
    downloading: { view: 'screen', download: downloadState('downloading', { receivedBytes: PART, filesDone: 2 }), eta: 3 * 3600 },
    'waiting-wifi': { view: 'screen', download: downloadState('waitingWifi', { receivedBytes: PART, filesDone: 2 }) },
    paused: { view: 'screen', download: downloadState('paused', { receivedBytes: PART, filesDone: 2 }) },
    checking: { view: 'screen', download: downloadState('checking', { receivedBytes: 46_920_532_176, filesDone: 36, checked: 12 }) },
    // 40.0 GB free against the 46.9 GB model and its 2 GB margin.
    'not-enough-space': { view: 'screen', download: downloadState('none'), free: 40_000_000_000 },
    ready: { view: 'screen', download: downloadState('ready') },
    chatting: { view: 'screen', download: downloadState('ready'), chat: true },
    'stopped-error': { view: 'screen', download: downloadState('stopped', { receivedBytes: 21_600_000_000, filesDone: 5, error: 'The network connection was lost.' }) },
    redownloading: {
        view: 'screen',
        download: downloadState('downloading', { receivedBytes: 30_200_000_000, filesDone: 7, refetching: 'model-00006-of-00011.safetensors' }),
    },
    'cancel-confirm': { view: 'screen', download: downloadState('downloading', { receivedBytes: PART, filesDone: 2 }), ask: 'cancel' },
    'unreachable-no-model': { view: 'unreachable', download: downloadState('none') },
    'unreachable-ready': { view: 'unreachable', download: downloadState('ready') },
};

const REPLY =
    'A few names for a dog who loves the trail: Juniper, Summit, Scout, Ridge and Maple. Scout and Ridge are short enough to call across a windy ridge.';

/** Seeds what only time would bring: the estimate, or a streamed reply. Rendered after the screen, so it runs once the screen has mounted. */
function Script({ scene, fake }: { scene: OfflineScene; fake: ReturnType<typeof fakeOfflineEngine> }) {
    useEffect(() => {
        if (scene.eta !== undefined) useOfflineStore.setState({ eta: scene.eta });
        if (!scene.chat) return undefined;
        const timers: ReturnType<typeof setTimeout>[] = [];
        let live = true;
        void (async () => {
            await useOfflineStore.getState().load();
            if (!live) return;
            void useOfflineStore.getState().send('Can you suggest a name for a dog who loves hiking?');
            const words = REPLY.split(' ').map((word, i, all) => (i < all.length - 1 ? `${word} ` : word));
            words.forEach((word, i) => timers.push(setTimeout(() => fake.emit(word), 120 * (i + 1))));
            timers.push(setTimeout(() => fake.finish({ generated: 38, decodeTokensPerSecond: 6.1, ttftSeconds: 2.4 }), 120 * (words.length + 2)));
        })();
        return () => {
            live = false;
            timers.forEach(clearTimeout);
        };
    }, [scene, fake]);
    return null;
}

/** The "Can't reach your PC" notice as the setup gate shows it, with the developer switch on. */
function UnreachableNotice() {
    const t = useT();
    const line = useOfflineUnreachableLine();
    return (
        <Screen scroll banner={null}>
            <Stack padding="lg">
                <Notice tone="warning" title={t('mobileApp.pairing.off.title')} message={t('mobileApp.pairing.unreachable.body')} action={{ label: t('mobileApp.pairing.off.retry'), onPress: () => undefined }}>
                    {line}
                </Notice>
            </Stack>
        </Screen>
    );
}

const INITIAL = useOfflineStore.getState();

export function OfflineSceneView({ scene }: { scene: OfflineScene }) {
    const [fake] = useState(() => fakeOfflineEngine(READY_FOLDER, { download: scene.download, free: scene.free ?? FREE }));
    // The screens mount only once the fake engine is in, so their own effects never reach for the native module.
    const seeded = useGalleryOfflineEngineSet();
    useEffect(() => {
        useOfflineStore.setState({ ...INITIAL, enabled: true, hydrated: true }, true);
        setGalleryOfflineEngine(fake.native);
        return () => {
            setGalleryOfflineEngine(null);
            useOfflineStore.setState(INITIAL, true);
        };
    }, [fake]);
    return (
        <UIProvider>
            <SheetScope>
                {!seeded ? null : scene.view === 'unreachable' ? (
                    <UnreachableNotice />
                ) : (
                    <>
                        <OfflineChatScreen onBack={() => undefined} initialAsk={scene.ask} />
                        <Script scene={scene} fake={fake} />
                    </>
                )}
            </SheetScope>
        </UIProvider>
    );
}
