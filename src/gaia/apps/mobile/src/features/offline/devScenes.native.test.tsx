// Copyright(C) 2026 Advanced Micro Devices, Inc. All rights reserved.
// SPDX-License-Identifier: MIT

import { render, screen, waitFor } from '@testing-library/react-native';
import { Platform } from 'react-native';
import { SafeAreaProvider } from 'react-native-safe-area-context';

import OfflineGalleryRoute from '@/app/dev/offline';
import { sheetStore } from '@/ui/overlays/sheetStore';

import { OFFLINE_SCENES } from './devScenes';
import { offlineEngineAvailable } from './offlineStore';

jest.mock('../../../optional-modules/gaia-offline-engine', () => ({ offlineEngine: () => null }));
jest.mock('@/features/nav/ScreenHeader', () => ({ ScreenHeader: () => null }));
let mockState: string | undefined;
jest.mock('expo-router', () => ({
    Redirect: () => null,
    useIsFocused: () => true,
    useLocalSearchParams: () => ({ state: mockState }),
    useRouter: () => ({ push: jest.fn(), replace: jest.fn(), back: jest.fn(), canGoBack: () => false }),
}));

const describeNative = Platform.OS === 'web' ? describe.skip : describe;
const ISOLATES = /[\u2066-\u2069]/g;

type Node = typeof screen.root | string;
const strings = (node: Node): string[] => (typeof node === 'string' ? [node] : (node?.children.flatMap(strings) ?? []));

/** Every string on screen, one per line, with direction isolates taken out. */
const shown = () => strings(screen.root).join('\n').replace(ISOLATES, '');

const mount = () =>
    render(
        <SafeAreaProvider initialMetrics={{ frame: { x: 0, y: 0, width: 390, height: 800 }, insets: { top: 0, left: 0, right: 0, bottom: 0 } }}>
            <OfflineGalleryRoute />
        </SafeAreaProvider>,
    );

/** The words a scene is for, as a screen shows them once the fake engine has answered. */
const SAYS: Record<string, RegExp> = {
    'empty-no-model': /^This phone has 87\.3 GB free\.$/,
    downloading: /^12\.4 GB of 46\.9 GB · about 3 hours left$/,
    'downloading-notifications-off': /^You can switch apps or lock your phone\. The download keeps going, but notifications are off for GAIA, so check back here to see when it's done\.$/,
    'downloading-notifications-unasked': /^You can switch apps or lock your phone\. The download keeps going\.$/,
    stalled: /^Nothing has arrived for over a minute\. Retry picks up where it left off\.$/,
    'waiting-wifi': /^Paused until this phone is on Wi\u2011Fi\.$/,
    paused: /^Paused\. 12\.4 GB of 46\.9 GB downloaded\.$/,
    checking: /^Checking the downloaded files \(12 of 37\)\.$/,
    'not-enough-space': /^This phone needs 48\.9 GB free and has 40\.0 GB\.$/,
    ready: /^Large is ready \(46\.9 GB\)\.$/,
    'last-crash': /^The last offline run stopped while reading your message\. Share run log in Settings › Advanced › Developer sends the details\.$/,
    // The whole reply, once the fake engine has streamed every piece and ended the turn.
    chatting: /^A few names for a dog who loves the trail: .* Scout and Ridge are short enough to call across a windy ridge\.$/,
    'stopped-error': /^The download stopped: The network connection was lost\. Retry picks up where it left off\.$/,
    redownloading: /^Downloading model-00006-of-00011\.safetensors again: it didn't match\.$/,
    'cancel-confirm': /^Delete the download\?$/,
    'import-found': /^Use the copied model folder$/,
    'import-checking': /^Checking the copied files \(12 of 37\)\.$/,
    'import-bad-hash': /^model-00006-of-00011\.safetensors from the copied folder didn't match, so GAIA is downloading just that file again over Wi\u2011Fi\.$/,
    'import-done': /^The copied model folder is in place\.$/,
    picker: /^Qwen4 35B · 46\.9 GB · smarter, needs 8 GB of memory$/,
    'picker-large-refused-memory': /^Needs 8 GB of memory; this phone has 4 GB\.$/,
    'picker-large-refused-storage': /^Needs 48\.9 GB free; this phone has 10\.2 GB\.$/,
    'small-downloading': /^700 MB of 1\.3 GB · about 8 min left$/,
    'small-ready': /^Small is ready \(1\.3 GB\)\.$/,
    'large-ready-small-selected': /^Downloaded$/,
    'share-log': /^Each offline reply adds a line: speed, time to first word, memory, heat and battery\. It never holds what you or the model wrote\.$/,
    'share-log-empty': /^No run log yet: it starts with the first offline reply\.$/,
    'unreachable-no-model': /^Set up offline chat$/,
    'unreachable-ready': /^Chat on this phone$/,
    'sheet-ready-downloading': /^Downloading 26% · Wi-Fi only$/,
    'sheet-download-refused': /^Needs 8 GB of memory; this phone has 4 GB\.$/,
    'sheet-none-fit': /^This phone doesn't have the memory for an on-device model\.$/,
    'confirm-to-phone': /^Start a chat on this phone\?$/,
    'confirm-to-pc': /^Continue on your PC\?$/,
    'new-chat-phone': /^Runs on this phone, with no PC\. Plain chat only: no tools, files or memory\.$/,
    'drawer-phone-chat': /^Pack list for a two-day hike$/,
    'settings-run-mode': /^Runs here with no PC\. Plain chat: no tools, files or memory\.$/,
    'settings-small-withdrawn': /^Qwen3\.5 2B is off for now: it didn't pass GAIA's quality checks on phones\. Its download \(1\.3 GB\) stays on this phone, unused, until you delete it\.$/,
    'sheet-small-withdrawn': /^To free the space, open Settings › Models › Run mode and delete it there\.$/,
    'screen-small-withdrawn': /^Qwen3\.5 2B is off for now: .* until you delete it\.$/,
};

describeNative('/dev/offline', () => {
    beforeEach(() => sheetStore.reset());

    it('has a check for every scene', () => {
        expect(Object.keys(SAYS).sort()).toEqual(Object.keys(OFFLINE_SCENES).sort());
    });

    it.each(Object.keys(OFFLINE_SCENES))('renders the %s scene on the fake engine', async (name) => {
        mockState = name;
        const { unmount } = await mount();
        await waitFor(() => expect(shown()).toMatch(new RegExp(SAYS[name]!.source, 'm')), { timeout: 8000 });
        await unmount();
        // The real module comes back once the scene closes.
        expect(offlineEngineAvailable()).toBe(false);
    }, 15000);
});
