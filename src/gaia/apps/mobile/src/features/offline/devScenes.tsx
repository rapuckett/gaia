// Copyright(C) 2026 Advanced Micro Devices, Inc. All rights reserved.
// SPDX-License-Identifier: MIT

import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { useEffect, useState } from 'react';

import { GaiaClientProvider } from '@/data/GaiaClientProvider';

import { useT } from '@/i18n/useT';
import { Notice, Screen, SheetScope, Stack, UIProvider } from '@/ui';
import { downloadState, fakeNotifier, fakeOfflineEngine, READY_FOLDER } from '@/test-support/fakeOfflineEngine';

import type { OfflineDownloadState } from '../../../optional-modules/gaia-offline-engine';
import type { NotifyAnswer } from './downloadNotify';
import { OFFLINE_MODELS, setSmallModelOfferedForTests, type OfflineModelKey } from './modelFiles';
import { OfflineChatScreen } from './OfflineChatScreen';
import { OfflineEngineCard } from './OfflineEngineCard';
import { setGalleryOfflineEngine, setOfflineNotifier, STALL_MS, useGalleryOfflineEngineSet, useOfflineStore } from './offlineStore';
import { OfflineUnreachableLine } from './OfflineUnreachable';
import { PlaceScene, placeSceneClient, type PlaceView } from './placeScenes';

export interface OfflineScene {
    /** developer: the Settings > Developer card; the place views run on a fake PC as well (see placeScenes). */
    view: 'screen' | 'unreachable' | 'developer' | PlaceView;
    /** The model the picker is on; the Large one unless the scene says. */
    selected?: OfflineModelKey;
    /** The selected model's download. */
    download: OfflineDownloadState;
    /** The other model's download; none unless the scene says. */
    other?: OfflineDownloadState;
    /** Installed memory in GB; 8 unless the scene is about memory. */
    memoryGb?: number;
    /** What iOS lets the app still allocate, in bytes; 5 GB unless the scene is about memory. */
    available?: number;
    /** Free bytes on the phone; 87.3 GB unless the scene is about space. */
    free?: number;
    /** Seconds left, as the store says it after a minute of steady speed. */
    eta?: number;
    /** Loads the model and streams a reply. */
    chat?: boolean;
    ask?: 'cancel';
    /** A model folder Finder copied into the app's files. */
    copied?: boolean;
    /** The model folder in place came from a Finder copy. */
    imported?: boolean;
    /** runs.jsonl exists. */
    runLog?: boolean;
    /** The last offline run died during this step. */
    crash?: string;
    /** What the phone says about notifications; allowed unless the scene says. */
    notify?: NotifyAnswer | null;
    /** The download has received nothing for over a minute. */
    stalled?: boolean;
    /** The Small model as this build ships it (SMALL_MODEL_OFFERED); the other scenes show it offered, as once it passes. */
    smallOff?: boolean;
    /** A conversation already on the phone, as the drawer shows it. */
    messages?: boolean;
}

const FREE = 87_300_000_000;
const COPIED_ROOT = '/var/mobile/Containers/Data/Application/APP/Documents';
const RUN_LOG = 'file:///var/mobile/Containers/Data/Application/APP/Library/Application%20Support/GaiaOfflineEngine/runs.jsonl';
const PART = 12_400_000_000;
const SMALL_PART = 700_000_000;
const small = (phase: OfflineDownloadState['phase'], patch: Partial<OfflineDownloadState> = {}) => downloadState(phase, patch, 'small');

/** `/dev/offline?state=<name>`: the offline screens on the fake engine, which a web export can render. */
export const OFFLINE_SCENES: Record<string, OfflineScene> = {
    'empty-no-model': { view: 'screen', download: downloadState('none') },
    downloading: { view: 'screen', download: downloadState('downloading', { receivedBytes: PART, filesDone: 2 }), eta: 3 * 3600 },
    'downloading-notifications-off': { view: 'screen', download: downloadState('downloading', { receivedBytes: PART, filesDone: 2 }), eta: 3 * 3600, notify: { state: 'off' } },
    'downloading-notifications-unasked': { view: 'screen', download: downloadState('downloading', { receivedBytes: PART, filesDone: 2 }), eta: 3 * 3600, notify: null },
    stalled: { view: 'screen', download: downloadState('downloading', { receivedBytes: PART, filesDone: 2 }), stalled: true },
    'waiting-wifi': { view: 'screen', download: downloadState('waitingWifi', { receivedBytes: PART, filesDone: 2 }) },
    paused: { view: 'screen', download: downloadState('paused', { receivedBytes: PART, filesDone: 2 }) },
    checking: { view: 'screen', download: downloadState('checking', { receivedBytes: 46_920_532_176, filesDone: 36, checked: 12 }) },
    // 40.0 GB free against the 46.9 GB model and its 2 GB margin.
    'not-enough-space': { view: 'screen', download: downloadState('none'), free: 40_000_000_000 },
    ready: { view: 'screen', download: downloadState('ready') },
    'last-crash': { view: 'screen', download: downloadState('ready'), crash: 'prefill', runLog: true },
    chatting: { view: 'screen', download: downloadState('ready'), chat: true },
    'stopped-error': { view: 'screen', download: downloadState('stopped', { receivedBytes: 21_600_000_000, filesDone: 5, error: 'The network connection was lost.' }) },
    redownloading: {
        view: 'screen',
        download: downloadState('downloading', { receivedBytes: 30_200_000_000, filesDone: 7, refetching: 'model-00006-of-00011.safetensors' }),
    },
    'cancel-confirm': { view: 'screen', download: downloadState('downloading', { receivedBytes: PART, filesDone: 2 }), ask: 'cancel' },
    'import-found': { view: 'screen', download: downloadState('none'), copied: true },
    'import-checking': { view: 'screen', download: downloadState('checking', { receivedBytes: 46_920_532_176, filesDone: 36, checked: 12 }), imported: true },
    'import-bad-hash': {
        view: 'screen',
        download: downloadState('downloading', { receivedBytes: 41_918_673_444, filesDone: 35, refetching: 'model-00006-of-00011.safetensors' }),
        imported: true,
    },
    'import-done': { view: 'screen', download: downloadState('ready'), imported: true },
    // The picker: Small on by default, both rows fitting.
    picker: { view: 'screen', selected: 'small', download: small('none'), other: downloadState('none') },
    // An iPhone SE: 4 GB of memory, so Large is refused; 2.4 GB is what iOS lets the app allocate with the increased limit.
    'picker-large-refused-memory': { view: 'screen', selected: 'small', download: small('none'), other: downloadState('none'), memoryGb: 4, available: 2_400_000_000, free: 10_200_000_000 },
    // 10.2 GB free against the 46.9 GB model and its 2 GB margin.
    'picker-large-refused-storage': { view: 'screen', selected: 'small', download: small('none'), other: downloadState('none'), free: 10_200_000_000 },
    'small-downloading': { view: 'screen', selected: 'small', download: small('downloading', { receivedBytes: SMALL_PART, filesDone: 0 }), other: downloadState('none'), eta: 8 * 60 },
    'small-ready': { view: 'screen', selected: 'small', download: small('ready'), other: downloadState('none') },
    'large-ready-small-selected': { view: 'screen', selected: 'small', download: small('none'), other: downloadState('ready') },
    'share-log': { view: 'developer', download: downloadState('ready'), runLog: true },
    'share-log-empty': { view: 'developer', download: downloadState('none') },
    'unreachable-no-model': { view: 'unreachable', download: downloadState('none') },
    'unreachable-ready': { view: 'unreachable', download: downloadState('ready') },
    // The model sheet with its three places: Small downloaded, Large downloading.
    'sheet-ready-downloading': { view: 'sheet', selected: 'small', download: small('ready'), other: downloadState('downloading', { receivedBytes: PART, filesDone: 2 }) },
    // Small to download; an iPhone SE's 4 GB can't hold Large, so it stays listed, disabled, with the numbers.
    'sheet-download-refused': { view: 'sheet', selected: 'small', download: small('none'), other: downloadState('none'), memoryGb: 4, available: 2_400_000_000 },
    'sheet-none-fit': { view: 'sheet', selected: 'small', download: small('none'), other: downloadState('none'), memoryGb: 4, available: 1_000_000_000 },
    'confirm-to-phone': { view: 'confirmPhone', selected: 'small', download: small('ready') },
    'confirm-to-pc': { view: 'confirmPc', selected: 'small', download: small('ready') },
    'new-chat-phone': { view: 'newChat', selected: 'small', download: small('ready') },
    'drawer-phone-chat': { view: 'drawer', selected: 'small', download: small('ready'), messages: true },
    'settings-run-mode': { view: 'settings', selected: 'small', download: small('ready'), other: downloadState('downloading', { receivedBytes: PART, filesDone: 2 }) },
    // Small turned off with its download still on the phone: the reason, and Delete where the download is managed.
    'settings-small-withdrawn': { view: 'settings', selected: 'large', download: downloadState('none'), other: small('ready'), smallOff: true },
    'sheet-small-withdrawn': { view: 'sheet', selected: 'large', download: downloadState('ready'), other: small('ready'), smallOff: true },
    'screen-small-withdrawn': { view: 'screen', selected: 'large', download: downloadState('none'), other: small('ready'), smallOff: true },
};

const PLACE_VIEWS: readonly string[] = ['sheet', 'confirmPhone', 'confirmPc', 'newChat', 'drawer', 'settings'];

const REPLY =
    'A few names for a dog who loves the trail: Juniper, Summit, Scout, Ridge and Maple. Scout and Ridge are short enough to call across a windy ridge.';

/** Seeds what only time would bring: the estimate, or a streamed reply. Rendered after the screen, so it runs once the screen has mounted. */
function Script({ scene, fake }: { scene: OfflineScene; fake: ReturnType<typeof fakeOfflineEngine> }) {
    useEffect(() => {
        if (scene.eta !== undefined) useOfflineStore.setState((s) => ({ models: { ...s.models, [s.selected]: { ...s.models[s.selected], eta: scene.eta ?? null } } }));
        // A minute with nothing arriving, as the store's stall check sees it.
        if (scene.stalled) useOfflineStore.getState().checkStalls(Date.now() + STALL_MS);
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

/** The "Can't reach your PC" notice as the setup gate shows it, on a phone that can hold a model. */
function UnreachableNotice() {
    const t = useT();
    return (
        <Screen scroll banner={null}>
            <Stack padding="lg">
                <Notice tone="warning" title={t('mobileApp.pairing.off.title')} message={t('mobileApp.pairing.unreachable.body')}>
                    <OfflineUnreachableLine retry={{ label: t('mobileApp.pairing.off.retry'), onPress: () => undefined }} />
                </Notice>
            </Stack>
        </Screen>
    );
}

const INITIAL = useOfflineStore.getState();

export function OfflineSceneView({ scene }: { scene: OfflineScene }) {
    const selected = scene.selected ?? 'large';
    const other = selected === 'large' ? 'small' : 'large';
    const [fake] = useState(() =>
        fakeOfflineEngine(READY_FOLDER, {
            [selected === 'large' ? 'download' : 'smallDownload']: scene.download,
            [other === 'large' ? 'download' : 'smallDownload']: scene.other ?? downloadState('none', {}, other),
            free: scene.free ?? FREE,
            physical: (scene.memoryGb ?? 8) * 1024 ** 3,
            available: scene.available,
            [selected === 'large' ? 'copied' : 'smallCopied']: scene.copied ? `${COPIED_ROOT}/${OFFLINE_MODELS[selected].folder}` : null,
            runLog: scene.runLog ? RUN_LOG : null,
            crash: scene.crash ? { step: scene.crash, model: 'qwen4-35b-a3b', startedAt: '2026-12-13T16:00:00.000Z' } : null,
        }),
    );
    // The screens mount only once the fake engine is in, so their own effects never reach for the native module.
    const seeded = useGalleryOfflineEngineSet();
    useEffect(() => {
        useOfflineStore.setState(
            {
                ...INITIAL,
                hydrated: true,
                selected,
                models: { ...INITIAL.models, [selected]: { ...INITIAL.models[selected], imported: !!scene.imported } },
                messages: scene.messages ? [{ id: 'u1', role: 'user', text: 'Pack list for a two-day hike' }, { id: 'a1', role: 'assistant', text: 'Water, layers, a map and snacks.' }] : [],
            },
            true,
        );
        setOfflineNotifier(fakeNotifier(scene.notify === undefined ? { state: 'granted' } : scene.notify));
        setSmallModelOfferedForTests(!scene.smallOff);
        setGalleryOfflineEngine(fake.native);
        return () => {
            setGalleryOfflineEngine(null);
            setSmallModelOfferedForTests();
            setOfflineNotifier(null);
            useOfflineStore.setState(INITIAL, true);
        };
    }, [fake, scene, selected]);
    // The place scenes run on a fake PC; the offline screens have none, as on a phone away from it.
    const [queryClient] = useState(() => new QueryClient({ defaultOptions: { queries: { retry: false } } }));
    const [pc] = useState(() => (PLACE_VIEWS.includes(scene.view) ? placeSceneClient() : null));
    return (
        <QueryClientProvider client={queryClient}>
        <GaiaClientProvider client={pc}>
        <UIProvider>
            <SheetScope>
                {!seeded ? null : PLACE_VIEWS.includes(scene.view) ? (
                    <PlaceScene view={scene.view as PlaceView} />
                ) : scene.view === 'unreachable' ? (
                    <UnreachableNotice />
                ) : scene.view === 'developer' ? (
                    <Screen scroll banner={null}>
                        <Stack padding="lg">
                            <OfflineEngineCard />
                        </Stack>
                    </Screen>
                ) : (
                    <>
                        <OfflineChatScreen onBack={() => undefined} initialAsk={scene.ask} />
                        <Script scene={scene} fake={fake} />
                    </>
                )}
            </SheetScope>
        </UIProvider>
        </GaiaClientProvider>
        </QueryClientProvider>
    );
}
