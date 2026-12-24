// Copyright(C) 2026 Advanced Micro Devices, Inc. All rights reserved.
// SPDX-License-Identifier: MIT

import AsyncStorage from '@react-native-async-storage/async-storage';
import { act, fireEvent, screen } from '@testing-library/react-native';
import { Platform } from 'react-native';

import type { CreateSessionRequest, Session, SetupCheck } from '@/api/client.types';
import { ChatScreen } from '@/features/chat/ChatScreen';
import { useComposerQueueStore, type HeldMessage } from '@/features/composer/composerQueue';
import { setNewChatChoices } from '@/features/composer/newChatChoices';
import { NewChatScreen } from '@/features/new-chat';
import { PcReachHost } from '@/features/setup/PcReachHost';
import { SetupGate } from '@/features/setup/SetupGate';
import { translator } from '@/i18n/useT';
import { useConnectionStore } from '@/state/connection';
import { useStartupHoldStore } from '@/state/startupHold';
import { advance, CHAT, fakePc, mountChat, quit, type } from '@/test-support/unsentChat';

import { WaitingMessagesHost } from './WaitingMessagesHost';

let mockPath = '/';
const mockRouter = { replace: jest.fn(), push: jest.fn(), navigate: jest.fn(), back: jest.fn(), canGoBack: () => false };
jest.mock('expo-router', () => ({ useIsFocused: () => true, usePathname: () => mockPath, useRouter: () => mockRouter }));
jest.mock('expo-constants', () => ({ __esModule: true, default: { expoConfig: { version: 'test' } } }));
jest.mock('@/features/banners/useBannerPick', () => ({ useBannerPick: () => ({ picked: null, refetch: jest.fn(), status: {} }) }));
jest.mock('@/features/nav/ScreenHeader', () => ({ ScreenHeader: () => null }));
jest.mock('@/features/chat/header', () => ({ ChatHeader: () => null }));
jest.mock('@/ui/controls/DotGrid', () => ({ DotGrid: () => null }));
jest.mock('@/features/setup/SetupScreen', () => ({
    SetupScreen: () => {
        const { Text } = jest.requireActual('react-native');
        return <Text>Setup</Text>;
    },
}));

const describeNative = Platform.OS === 'web' ? describe.skip : describe;
const t = translator('en');
const HIDDEN = { includeHiddenElements: true };
const CHECK_MS = 20_000;
const POLLED_MS = 31_000;

/** A PC that says at once that it runs, and whose setup check takes `CHECK_MS`. */
function slowCheck(check: Partial<SetupCheck> = {}) {
    const pc = Object.assign(fakePc(), { made: [] as CreateSessionRequest[] });
    pc.client.createSession = async (request = {}) => {
        pc.made.push(request);
        return { id: CHAT, title: 'A chat', document_ids: [], private: request.private } as unknown as Session;
    };
    pc.client.checkSetup = () => new Promise((resolve) => setTimeout(() => resolve({ ready: true, ...check } as SetupCheck), CHECK_MS));
    return pc;
}

const launch = (pc: ReturnType<typeof slowCheck>) =>
    mountChat(
        pc.client,
        <SetupGate>
            <PcReachHost />
            <WaitingMessagesHost />
            {mockPath === '/' ? <NewChatScreen onOpen={jest.fn()} onChooseDocuments={jest.fn()} /> : mockPath === '/settings' ? null : <ChatScreen sessionId={CHAT} />}
        </SetupGate>,
    );

const waiting: HeldMessage = { id: 1, text: 'Waiting', state: 'queued' };
const wait = (chat: string) => act(async () => useComposerQueueStore.setState({ byChat: { [chat]: [waiting] } }));
const sent = (pc: ReturnType<typeof slowCheck>) => pc.client.sent.map((s) => s.message);

describeNative('messages under the start screen', () => {
    beforeEach(async () => {
        jest.useFakeTimers();
        await AsyncStorage.clear();
        useStartupHoldStore.setState({ held: false });
        await act(async () => useConnectionStore.getState().setConnection({ baseUrl: 'https://pc-a.local:4243', pcId: 'pc-a' }));
    });
    afterEach(async () => {
        await quit();
        setNewChatChoices();
        jest.useRealTimers();
    });

    it.each([
        ['the start page', '/', ''],
        ['an open chat', `/chat/${CHAT}`, CHAT],
        ['another screen, for a new chat', '/settings', ''],
        ['another screen, for a chat', '/settings', CHAT],
    ])('wait on %s until the setup check is done, though the PC says it runs, then go out once', async (_name, path, chat) => {
        mockPath = path;
        const pc = slowCheck();
        await launch(pc);
        await wait(chat);
        await advance(CHECK_MS - 2_000);
        expect(sent(pc)).toEqual([]);
        expect(pc.made).toEqual([]);
        await advance(POLLED_MS);
        expect(sent(pc)).toEqual(['Waiting']);
        expect(pc.made).toHaveLength(chat ? 0 : 1);
    });

    it.each([['/'], [`/chat/${CHAT}`], ['/settings']])('stay on the phone when the PC turns out to need setup, on %s', async (path) => {
        mockPath = path;
        const pc = slowCheck({ ready: false, stage: 'models' } as Partial<SetupCheck>);
        await launch(pc);
        await wait(path === `/chat/${CHAT}` ? CHAT : '');
        await advance(CHECK_MS + POLLED_MS);
        expect(screen.getByText('Setup')).toBeTruthy();
        expect(sent(pc)).toEqual([]);
        expect(pc.made).toEqual([]);
    });

    it('left from the last run never go out by themselves', async () => {
        mockPath = '/';
        const first = slowCheck();
        await launch(first);
        await advance(2_000);
        await type('First');
        expect(first.made).toEqual([]);
        await quit();
        const pc = slowCheck();
        await launch(pc);
        await advance(CHECK_MS + POLLED_MS);
        expect(screen.getByText('First')).toBeTruthy();
        expect(screen.getByText(t('queue.notSentBare'))).toBeTruthy();
        expect(sent(pc)).toEqual([]);
        expect(pc.made).toEqual([]);
    });

    it('has a page that takes no taps, opens no keyboard and is hidden from the screen reader', async () => {
        mockPath = '/';
        const pc = slowCheck();
        await launch(pc);
        await act(async () => void (await jest.advanceTimersByTimeAsync(300)));
        expect(screen.getByTestId('startup-cover')).toBeTruthy();
        expect(screen.queryByTestId('composer-input')).toBeNull();
        expect(screen.getByTestId('composer-input', HIDDEN).props.autoFocus).toBeFalsy();
        const openMenu = async () => {
            await fireEvent.press(screen.getByTestId('composer-attach', HIDDEN));
            await act(async () => void (await jest.advanceTimersByTimeAsync(300)));
            return screen.queryAllByRole('switch', { name: /Private/, ...HIDDEN }).length > 0;
        };
        expect(await openMenu()).toBe(false);
        await advance(2_000);
        expect(screen.queryByTestId('startup-cover')).toBeNull();
        expect(screen.getByTestId('composer-input')).toBeTruthy();
        expect(await openMenu()).toBe(true);
    });
});
