// Copyright(C) 2026 Advanced Micro Devices, Inc. All rights reserved.
// SPDX-License-Identifier: MIT

import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { fireEvent, render, screen, waitFor } from '@testing-library/react-native';
import { Platform } from 'react-native';
import { SafeAreaProvider } from 'react-native-safe-area-context';

import type { SystemStatus } from '@webui/types';
import { createFakeClient } from '@/api/fake';
import { GaiaClientProvider } from '@/data';
import { setOfflineNotifier, stopFollowingDownloads, stopIdleRelease, useOfflineStore } from '@/features/offline/offlineStore';
import { OFFLINE_RESUME, useNextChatPlace } from '@/features/offline/placeSwitch';
import { openSettings } from '@/features/settings/openSettings';
import { downloadState, fakeNotifier, fakeOfflineEngine, READY_FOLDER } from '@/test-support/fakeOfflineEngine';
import { UIProvider } from '@/ui';

import { NewChatScreen } from './NewChatScreen';
import { useQuickTourStore } from './quickTour';
import { setSmallModelOfferedForTests } from '@/features/offline/modelFiles';

let mockNative: ReturnType<typeof fakeOfflineEngine>['native'] | null = null;
jest.mock('../../../optional-modules/gaia-offline-engine', () => ({ offlineEngine: () => mockNative }));
jest.mock('@/features/nav/ScreenHeader', () => ({ ScreenHeader: () => null }));
jest.mock('@/features/settings/openSettings', () => ({ openSettings: jest.fn() }));
jest.mock('expo-font', () => ({ useFonts: () => [true, null] }));
jest.mock('expo-constants', () => ({ __esModule: true, default: { expoConfig: { version: 'test' } } }));
const mockPush = jest.fn();
jest.mock('expo-router', () => ({
    useIsFocused: () => true,
    useRouter: () => ({ push: mockPush, replace: jest.fn(), back: jest.fn(), canGoBack: () => false }),
    usePathname: () => '/new',
}));

const describeNative = Platform.OS === 'web' ? describe.skip : describe;
// These cover the Small model as offered; the flag-off tests turn it back off.
const INITIAL = { ...useOfflineStore.getState(), selected: 'small' as const };
beforeEach(() => setSmallModelOfferedForTests(true));
afterEach(() => setSmallModelOfferedForTests());
const opts = { includeHiddenElements: true };

const READY = {
    lemonade_running: true, context_size_sufficient: true, model_context_size: 65536, download_progress: null,
    init_state: 'ready', model_loaded: 'Gemma-4-E4B-it-GGUF',
} as unknown as SystemStatus;

async function mount({ paired = true, engine = true } = {}) {
    const offline = engine ? fakeOfflineEngine(READY_FOLDER, { smallDownload: downloadState('ready', {}, 'small'), download: downloadState('none') }) : null;
    mockNative = offline?.native ?? null;
    const fake = createFakeClient({ status: READY });
    const client = { ...fake, createSession: jest.fn(fake.createSession) };
    await render(
        <SafeAreaProvider initialMetrics={{ frame: { x: 0, y: 0, width: 390, height: 800 }, insets: { top: 0, left: 0, right: 0, bottom: 0 } }}>
            <QueryClientProvider client={new QueryClient({ defaultOptions: { queries: { retry: false } } })}>
                <GaiaClientProvider client={paired ? client : null}>
                    <UIProvider>
                        <NewChatScreen onOpen={() => undefined} onChooseDocuments={() => undefined} initialText="Plan the trip" />
                    </UIProvider>
                </GaiaClientProvider>
            </QueryClientProvider>
        </SafeAreaProvider>,
    );
    return { client, offline };
}

async function pickPhone() {
    await fireEvent.press(await screen.findByTestId('composer-attach', opts));
    await fireEvent.press(await screen.findByTestId('composer-menu-runs-on', opts));
    await fireEvent.press(await screen.findByTestId('phone-model-row-small', opts));
}

describeNative('New chat on this phone', () => {
    beforeEach(() => {
        useOfflineStore.setState(INITIAL, true);
        useNextChatPlace.getState().clear();
        setOfflineNotifier(fakeNotifier());
        mockPush.mockClear();
        (openSettings as jest.Mock).mockClear();
    });
    afterEach(() => {
        stopFollowingDownloads();
        stopIdleRelease();
        setOfflineNotifier(null);
        mockNative = null;
    });

    it('opens the model sheet from the + menu\'s "Runs on" row, not Settings, with the phone\'s models in it', async () => {
        await mount();
        await fireEvent.press(await screen.findByTestId('composer-attach', opts));
        await fireEvent.press(await screen.findByTestId('composer-menu-runs-on', opts));
        expect(await screen.findByTestId('phone-model-group', opts)).toBeTruthy();
        expect(openSettings).not.toHaveBeenCalled();
    });

    it('picking a phone model only sets the place: the chip shows, the PC-only controls go, the lede shows, nothing is asked', async () => {
        await mount();
        expect(screen.getByTestId('permission-chip', opts)).toBeTruthy();
        await pickPhone();
        expect(await screen.findByTestId('on-phone-chip', opts)).toBeTruthy();
        expect(screen.getByLabelText('Runs on this phone. Change where it runs', opts)).toBeTruthy();
        expect(screen.queryByTestId('permission-chip', opts)).toBeNull();
        expect(screen.getByTestId('new-chat-phone-lede', opts)).toBeTruthy();
        expect(screen.queryByTestId('confirm-ok', opts)).toBeNull();
        expect(mockPush).not.toHaveBeenCalled();
    });

    it('sends the first message to the phone\'s engine only: no PC chat is made', async () => {
        const { client, offline } = await mount();
        await pickPhone();
        await fireEvent.press(await screen.findByTestId('composer-send', opts));
        expect(mockPush).toHaveBeenCalledWith(OFFLINE_RESUME);
        await waitFor(() => expect(offline!.native.chat).toHaveBeenCalledWith(expect.any(String), 'Plan the trip', expect.anything()));
        expect(client.createSession).not.toHaveBeenCalled();
        expect(useNextChatPlace.getState()).toMatchObject({ phone: null, chosen: false });
    });

    it('loads the phone model as soon as it is picked, so the first message only waits on its answer', async () => {
        const { offline } = await mount();
        expect(offline!.native.load).not.toHaveBeenCalled();
        await pickPhone();
        await waitFor(() => expect(useOfflineStore.getState()).toMatchObject({ phase: 'ready', loaded: 'small' }));
        await fireEvent.press(await screen.findByTestId('composer-send', opts));
        await waitFor(() => expect(offline!.native.chat).toHaveBeenCalledWith(expect.any(String), 'Plan the trip', expect.anything()));
        expect(offline!.native.load).toHaveBeenCalledTimes(1);
    });

    it('asks the PC to get its model ready when New chat opens on the PC, and not again once the chat runs on the phone', async () => {
        const { client } = await mount();
        await waitFor(() => expect(client.warmUpRequests).toEqual([false]));
        await pickPhone();
        expect(await screen.findByTestId('on-phone-chip', opts)).toBeTruthy();
        expect(client.warmUpRequests).toEqual([false]);
    });

    it('asks nothing of a PC that isn\'t paired', async () => {
        const { client } = await mount({ paired: false });
        expect(await screen.findByTestId('on-phone-chip', opts)).toBeTruthy();
        expect(client.warmUpRequests).toEqual([]);
    });

    it('✕ on the chip goes back to the PC', async () => {
        await mount();
        await pickPhone();
        await fireEvent.press(await screen.findByTestId('on-phone-chip-clear', opts));
        await waitFor(() => expect(screen.queryByTestId('on-phone-chip', opts)).toBeNull());
        expect(screen.getByTestId('permission-chip', opts)).toBeTruthy();
    });

    it('with no PC paired and a model on the phone, starts on the phone with the chip showing', async () => {
        await mount({ paired: false });
        expect(await screen.findByTestId('on-phone-chip', opts)).toBeTruthy();
        expect(screen.getByTestId('new-chat-phone-lede', opts)).toBeTruthy();
    });

    it('stays on the PC, with no phone chip, in a build without the engine', async () => {
        await mount({ paired: false, engine: false });
        expect(screen.queryByTestId('on-phone-chip', opts)).toBeNull();
    });

    it('keeps the quick tour away while the chat is set to run on the phone', async () => {
        useQuickTourStore.setState({ status: 'due', step: 0 });
        await mount();
        expect(await screen.findByTestId('quick-tour', opts)).toBeTruthy();
        await pickPhone();
        await waitFor(() => expect(screen.queryByTestId('quick-tour', opts)).toBeNull());
        expect(useQuickTourStore.getState().status).toBe('due');
    });
});
