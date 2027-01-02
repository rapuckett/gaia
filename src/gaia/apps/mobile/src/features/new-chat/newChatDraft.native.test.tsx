// Copyright(C) 2026 Advanced Micro Devices, Inc. All rights reserved.
// SPDX-License-Identifier: MIT

import AsyncStorage from '@react-native-async-storage/async-storage';
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { fireEvent, render, screen, waitFor } from '@testing-library/react-native';
import { Platform } from 'react-native';
import { SafeAreaProvider } from 'react-native-safe-area-context';

import type { SystemStatus } from '@webui/types';
import { createFakeClient } from '@/api/fake';
import { GaiaClientProvider } from '@/data';
import { NEW_CHAT, useComposerQueueStore } from '@/features/composer/composerQueue';
import { keepUnsent } from '@/features/composer/keepUnsent';
import { useConnectionStore } from '@/state/connection';
import { clearNewChatDraft, readNewChatDraft } from '@/state/newChatDraft';
import { removeRetiredKeys } from '@/state/retiredKeys';
import { UIProvider } from '@/ui';

import { NewChatScreen } from './NewChatScreen';

jest.mock('@/features/nav/ScreenHeader', () => ({ ScreenHeader: () => null }));
jest.mock('expo-font', () => ({ useFonts: () => [true, null] }));
jest.mock('expo-constants', () => ({ __esModule: true, default: { expoConfig: { version: 'test' } } }));
jest.mock('expo-router', () => ({
    useIsFocused: () => true,
    useRouter: () => ({ push: jest.fn(), replace: jest.fn(), back: jest.fn(), canGoBack: () => false }),
    usePathname: () => '/dev/composer',
}));

const describeNative = Platform.OS === 'web' ? describe.skip : describe;

const READY = {
    lemonade_running: true, context_size_sufficient: true, model_context_size: 65536, download_progress: null,
    init_state: 'ready', model_loaded: 'Gemma-4-E4B-it-GGUF',
} as unknown as SystemStatus;
const opts = { includeHiddenElements: true };
const KEY = 'gaia:draft:new-chat-v2:pc-a';

// A chat that never finishes being made keeps the sent message on its way.
async function mount() {
    const client = { ...createFakeClient({ status: READY }), createSession: jest.fn(() => new Promise<never>(() => undefined)) };
    return render(
        <SafeAreaProvider initialMetrics={{ frame: { x: 0, y: 0, width: 390, height: 800 }, insets: { top: 0, left: 0, right: 0, bottom: 0 } }}>
            <QueryClientProvider client={new QueryClient({ defaultOptions: { queries: { retry: false } } })}>
                <GaiaClientProvider client={client}>
                    <UIProvider>
                        <NewChatScreen onOpen={() => undefined} onChooseDocuments={() => undefined} />
                    </UIProvider>
                </GaiaClientProvider>
            </QueryClientProvider>
        </SafeAreaProvider>,
    );
}

const box = () => screen.getByTestId('composer-input', opts);
const type = (text: string) => fireEvent.changeText(box(), text);
/** Whatever text any draft key holds. */
const saved = async () => {
    const keys = (await AsyncStorage.getAllKeys()).filter((key) => key.startsWith('gaia:draft:'));
    return keys.length ? AsyncStorage.getItem(keys[0]) : null;
};

async function switchPrivate() {
    await fireEvent.press(await screen.findByTestId('composer-attach', opts));
    await fireEvent.press(await screen.findByTestId('composer-menu-private', opts));
    await fireEvent.press(screen.getByText('Cancel', opts));
}

describeNative('the unsent new-chat text', () => {
    beforeEach(async () => {
        await clearNewChatDraft('pc-a');
        await AsyncStorage.clear();
        useConnectionStore.getState().setConnection({ baseUrl: 'https://192.168.1.20:4243', pcId: 'pc-a' });
        useComposerQueueStore.setState({ byChat: {}, drafts: {}, boxOffDisk: false });
    });

    it('stays off storage from the moment Private is on until the box is emptied', async () => {
        await mount();
        await type('Plan the trip');
        await waitFor(async () => expect(await saved()).toBe('Plan the trip'));

        await switchPrivate();
        await waitFor(async () => expect(await saved()).toBeNull());
        await type('Plan the whole trip');
        await switchPrivate();
        await type('Plan the whole trip abroad');
        expect(await saved()).toBeNull();

        await type('');
        await type('Buy milk');
        await waitFor(async () => expect(await saved()).toBe('Buy milk'));
    });

    it('is still in the box when the page is opened again while the app runs', async () => {
        const first = await mount();
        await switchPrivate();
        await type('Plan the visit');
        await first.unmount();

        await mount();
        await waitFor(() => expect(box().props.value).toBe('Plan the visit'));
        await type('Plan the visit today');
        expect(await saved()).toBeNull();
    });

    it('stays off storage while its chat is being made, whatever the switch says by then', async () => {
        await mount();
        await switchPrivate();
        await type('Plan the move');
        await fireEvent.press(screen.getByTestId('composer-send', opts));
        await type('and the boxes');
        expect(await saved()).toBeNull();
        await switchPrivate();
        expect(await saved()).toBeNull();
    });

    it.each([
        [true, null],
        [false, 'Back again'],
    ])('keeps a returned message as it was written (off storage: %s)', async (boxOffDisk, kept) => {
        useComposerQueueStore.setState({ drafts: { [NEW_CHAT]: 'Back again' }, boxOffDisk });
        await mount();
        await waitFor(() => expect(box().props.value).toBe('Back again'));
        await waitFor(() => expect(useComposerQueueStore.getState().drafts[NEW_CHAT]).toBe(''));
        await waitFor(async () => expect(await saved()).toBe(kept));
    });

    const WAITING = { '': [{ id: 1, text: 'Back again', state: 'queued' }] };
    const CHOICES = { private: false, internet: true, mode: 'ask', documents: [], folder: null };

    it.each([
        ['a box text with no record', { held: {}, box: 'Back again' }, true],
        ['a box text written openly', { held: {}, box: 'Back again', boxOffDisk: false }, false],
        ['a waiting message whose choices are unreadable', { held: WAITING }, true],
    ])('brings back %s with how it may be kept', async (_name, unsent, boxOffDisk) => {
        await AsyncStorage.setItem('gaia:draft:unsent:pc-a', JSON.stringify({ undecided: {}, newChat: undefined, ...unsent }));
        const stop = keepUnsent();
        await waitFor(() => expect(useComposerQueueStore.getState().drafts[NEW_CHAT]).toBe('Back again'));
        expect(useComposerQueueStore.getState().boxOffDisk).toBe(boxOffDisk);
        stop();
    });

    it('brings a waiting message back to the box as written when its choices no longer fit', async () => {
        useComposerQueueStore.setState({ byChat: {} });
        await AsyncStorage.setItem('gaia:draft:unsent:pc-a', JSON.stringify({ undecided: {}, held: WAITING, newChat: { ...CHOICES, private: true } }));
        const stop = keepUnsent();
        // Written since launch, with other choices.
        useComposerQueueStore.setState({ byChat: { '': [{ id: 2, text: 'Later', state: 'queued' }] } });
        await waitFor(() => expect(useComposerQueueStore.getState().drafts[NEW_CHAT]).toBe('Back again'));
        expect(useComposerQueueStore.getState().boxOffDisk).toBe(true);
        stop();
    });

    it('from an earlier version is removed at launch without being shown', async () => {
        await AsyncStorage.setItem('gaia:draft:new-chat:pc-a', 'old A');
        await AsyncStorage.setItem('gaia:draft:new-chat:pc-b', 'old B');
        await AsyncStorage.setItem(KEY, 'new A');
        await removeRetiredKeys();
        expect((await AsyncStorage.getAllKeys()).filter((key) => key.startsWith('gaia:draft:'))).toEqual([KEY]);
        expect(await readNewChatDraft('pc-b')).toBe('');
    });
});
