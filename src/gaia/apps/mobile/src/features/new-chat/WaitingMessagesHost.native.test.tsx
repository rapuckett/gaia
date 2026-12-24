// Copyright(C) 2026 Advanced Micro Devices, Inc. All rights reserved.
// SPDX-License-Identifier: MIT

import AsyncStorage from '@react-native-async-storage/async-storage';
import { act, fireEvent, screen } from '@testing-library/react-native';
import { Platform } from 'react-native';
import { create } from 'zustand';

import type { CreateSessionRequest, Session, StreamEvent } from '@/api/client.types';
import { GaiaApiError, GaiaNetworkError } from '@/api/errors';
import { ChatScreen } from '@/features/chat/ChatScreen';
import { useComposerQueueStore } from '@/features/composer/composerQueue';
import { setNewChatChoices, useNewChatSwitches } from '@/features/composer/newChatChoices';
import { isMakingNewChat } from '@/features/composer/newChatLine';
import { NewChatScreen } from '@/features/new-chat';
import { GateReachProvider } from '@/features/setup/gateReach';
import { PcReachHost } from '@/features/setup/PcReachHost';
import { translator } from '@/i18n/useT';
import { useConnectionStore } from '@/state/connection';
import { usePcReachStore } from '@/state/pcReach';
import { advance, fakePc, mountChat, quit, READY, STARTING, type } from '@/test-support/unsentChat';

import { WaitingMessagesHost } from './WaitingMessagesHost';

const mockPage = create<{ path: string; gate: 'unknown' | null }>(() => ({ path: '/', gate: null }));
const mockReplace = jest.fn();
// One object, as the real one.
const mockRouter = { replace: mockReplace, push: jest.fn(), navigate: jest.fn(), back: jest.fn(), canGoBack: () => false };
jest.mock('expo-router', () => ({
    useIsFocused: () => true,
    usePathname: () => mockPage((s: { path: string }) => s.path),
    useRouter: () => mockRouter,
}));
jest.mock('expo-constants', () => ({ __esModule: true, default: { expoConfig: { version: 'test' } } }));
jest.mock('@/features/nav/ScreenHeader', () => ({ ScreenHeader: () => null }));
jest.mock('@/features/chat/header', () => ({ ChatHeader: () => null }));
jest.mock('@/ui/controls/DotGrid', () => ({ DotGrid: () => null }));

const describeNative = Platform.OS === 'web' ? describe.skip : describe;
const POLLED_MS = 31_000;
const go = async (path: string) => {
    await act(async () => mockPage.setState({ path }));
    await advance(1_000);
};
const connect = (id: string) => act(async () => useConnectionStore.getState().setConnection({ baseUrl: `https://${id}.local:4243`, pcId: id }));
const states = (chat: string) => (useComposerQueueStore.getState().byChat[chat] ?? []).map((m) => `${m.text}:${m.state}`);

function App() {
    const { path, gate } = mockPage();
    const chat = /^\/chat\/(.+)$/.exec(path)?.[1];
    return (
        <GateReachProvider value={gate}>
            <PcReachHost />
            <WaitingMessagesHost />
            {chat ? <ChatScreen key={chat} sessionId={chat} /> : path === '/settings' ? null : <NewChatScreen key={path} onOpen={jest.fn()} onChooseDocuments={jest.fn()} />}
        </GateReachProvider>
    );
}

/** A PC with any number of chats, each reply taking `replyMs`. */
async function start() {
    const pc = Object.assign(fakePc(), { up: false, made: [] as CreateSessionRequest[], replyMs: 10, sent: [] as string[], log: [] as string[], refuses: {} as Record<string, Error>, asks: '' });
    pc.client.createSession = async (request = {}) => {
        pc.made.push(request);
        return { id: `new-${pc.made.length}`, title: 'A chat', document_ids: [], private: request.private } as unknown as Session;
    };
    pc.client.getSession = async (id) => ({ id, title: 'A chat', document_ids: [] }) as unknown as Session;
    pc.client.getMessages = async () => ({ messages: [], total: 0 });
    pc.client.sendMessage = async function* (chat, text): AsyncGenerator<StreamEvent> {
        pc.log.push(`${chat}<${text}`);
        if (pc.refuses[chat]) throw pc.refuses[chat];
        yield { type: 'status', message: 'Thinking' } as StreamEvent;
        if (pc.asks === chat) {
            yield { type: 'permission_request', tool: 'run', args: {}, confirm_id: 'c1' } as unknown as StreamEvent;
            await new Promise(() => {});
        }
        await new Promise((done) => setTimeout(done, pc.replyMs));
        pc.log.push(`${chat}>${text}`);
        yield { type: 'done', message_id: pc.log.length + 100, content: 'Yes.' } as StreamEvent;
    };
    await mountChat(pc.client, <App />);
    await advance(5_000);
    return pc;
}

describeNative('messages waiting in chats that are not on screen', () => {
    beforeEach(async () => {
        jest.useFakeTimers();
        mockReplace.mockClear();
        await AsyncStorage.clear();
        mockPage.setState({ path: '/', gate: null });
        await connect('pc-a');
    });
    afterEach(async () => {
        await quit();
        setNewChatChoices();
        jest.useRealTimers();
    });

    it('go out from any screen, one chat after another and in order', async () => {
        const pc = await start();
        pc.replyMs = 5_000;
        await go('/chat/a');
        await type('A1');
        await type('A2');
        await go('/chat/b');
        await type('B1');
        await go('/settings');
        pc.up = true;
        await advance(POLLED_MS);
        await advance(POLLED_MS);
        expect(pc.log).toEqual(['a<A1', 'a>A1', 'a<A2', 'a>A2', 'b<B1', 'b>B1']);
    });

    it('make one new chat, as it was chosen, and move nobody to it', async () => {
        const pc = await start();
        await type('N1');
        await act(async () => useNewChatSwitches.setState({ private: true }));
        await type('N2');
        await go('/settings');
        pc.up = true;
        await advance(POLLED_MS);
        await advance(5_000);
        expect(pc.made).toEqual([expect.objectContaining({ private: true })]);
        expect(pc.log).toEqual(['new-1<N1', 'new-1>N1', 'new-1<N2', 'new-1>N2']);
        expect(mockReplace).not.toHaveBeenCalled();
    });

    it('make one chat, not one after another, when the line drops halfway', async () => {
        const pc = await start();
        pc.client.setPermissionMode = async () => {
            throw new GaiaNetworkError('https://pc.local', new Error('connection reset'));
        };
        await type('N1');
        await act(async () => useNewChatSwitches.setState({ mode: 'full_access' }));
        await go('/settings');
        pc.up = true;
        for (let i = 0; i < 5; i++) await advance(POLLED_MS);
        expect(pc.made).toHaveLength(1);
        expect(pc.log).toEqual([]);
        expect(states('')).toEqual(['N1:failed']);
        expect(useNewChatSwitches.getState().mode).toBe('full_access');
    });

    it.each([
        ['sent from the box', true],
        ['that had waited', false],
    ])('follow a first message %s into the one chat its page is making', async (_name, up) => {
        const pc = await start();
        const make = pc.client.createSession;
        let release = () => {};
        let asked = 0;
        pc.client.createSession = async (request) => {
            asked += 1;
            await new Promise<void>((done) => (release = done));
            return make(request);
        };
        if (up) {
            pc.up = true;
            await advance(POLLED_MS);
        }
        await type('N1');
        pc.up = true;
        await advance(POLLED_MS);
        expect(asked).toBe(1);
        await type('N2');
        await go('/settings');
        await advance(POLLED_MS);
        await act(async () => release());
        await advance(POLLED_MS);
        expect(asked).toBe(1);
        expect(pc.log).toEqual(['new-1<N1', 'new-1>N1', 'new-1<N2', 'new-1>N2']);
    });

    it('go out on the next PC though the first never finished making a chat, and after a failure', async () => {
        const pc = await start();
        const make = pc.client.createSession;
        pc.client.createSession = () => new Promise(() => {});
        await type('N1');
        pc.up = true;
        await advance(POLLED_MS);
        expect(isMakingNewChat()).toBe(true);
        await connect('pc-b');
        expect(isMakingNewChat()).toBe(false);
        pc.status = STARTING;
        await advance(POLLED_MS);
        await go('/new');
        await type('N2');
        pc.client.createSession = () => Promise.reject(new GaiaApiError(500, 'database is locked'));
        pc.status = READY;
        await advance(POLLED_MS);
        expect(states('')).toEqual(['N2:failed']);
        expect(isMakingNewChat()).toBe(false);
        pc.client.createSession = make;
        await fireEvent.press(screen.getByLabelText(translator('en')('queue.sendAgainAria', { text: 'N2' })));
        await go('/settings');
        await advance(POLLED_MS);
        expect(pc.log).toEqual(['new-1<N2', 'new-1>N2']);
    });

    it('go out once when the person opens the chat, or leaves it, halfway', async () => {
        const pc = await start();
        pc.replyMs = 4_000;
        await go('/chat/a');
        await type('A1');
        await type('A2');
        await go('/settings');
        pc.up = true;
        for (let i = 0; i < 40 && pc.log.length === 0; i++) await advance(1_000);
        await go('/chat/a');
        await go('/settings');
        await go('/chat/a');
        await advance(POLLED_MS);
        expect(pc.log).toEqual(['a<A1', 'a>A1', 'a<A2', 'a>A2']);
    });

    it('make one chat when the person walks between the start pages and other screens', async () => {
        const pc = await start();
        const make = pc.client.createSession;
        pc.client.createSession = async (request) => {
            await new Promise((done) => setTimeout(done, 6_000));
            return make(request);
        };
        await type('N1');
        await go('/settings');
        pc.up = true;
        for (const path of ['/new', '/settings', '/', '/settings', '/new', '/settings']) {
            await advance(6_000);
            await go(path);
        }
        await advance(POLLED_MS);
        expect(pc.made).toHaveLength(1);
        expect(pc.log).toEqual(['new-1<N1', 'new-1>N1']);
    });

    it('are held by no chat that waits for an approval', async () => {
        const pc = await start();
        pc.asks = 'a';
        await go('/chat/a');
        await type('A1');
        await type('A2');
        await go('/chat/b');
        await type('B1');
        await go('/settings');
        pc.up = true;
        await advance(POLLED_MS);
        await advance(POLLED_MS);
        expect(pc.log).toEqual(['a<A1', 'b<B1', 'b>B1']);
        expect(states('a')).toEqual(['A2:queued']);
    });

    it('are tried once when the PC refuses them, and stay in their chat', async () => {
        const pc = await start();
        pc.refuses.a = new GaiaApiError(422, 'Too long for this model.');
        await go('/chat/a');
        await type('A1');
        await go('/chat/b');
        await type('B1');
        await go('/settings');
        pc.up = true;
        await advance(POLLED_MS);
        await advance(POLLED_MS);
        expect(pc.log).toEqual(['a<A1', 'b<B1', 'b>B1']);
        expect(states('a')).toEqual(['A1:failed']);
    });

    it('wait for the PC to answer, for the start screen to go, and for GAIA to have started', async () => {
        const pc = await start();
        await go('/chat/a');
        await type('A1');
        await go('/settings');
        pc.up = true;
        pc.status = STARTING;
        await act(async () => mockPage.setState({ gate: 'unknown' }));
        await advance(POLLED_MS);
        // What the store holds before anything was heard from the PC.
        await act(async () => usePcReachStore.setState({ reach: 'answered' }));
        pc.status = READY;
        await advance(POLLED_MS);
        expect(pc.log).toEqual([]);
        pc.status = STARTING;
        await advance(POLLED_MS);
        await act(async () => mockPage.setState({ gate: null }));
        await advance(5_000);
        expect(pc.log).toEqual([]);
        pc.status = READY;
        await advance(POLLED_MS);
        expect(pc.log).toEqual(['a<A1', 'a>A1']);
    });

    it('never go to another PC', async () => {
        const pc = await start();
        await type('N1');
        await go('/chat/a');
        await type('A1');
        await go('/settings');
        await connect('pc-b');
        pc.up = true;
        await advance(POLLED_MS);
        expect(pc.log).toEqual([]);
        expect(pc.made).toEqual([]);
    });
});
