// Copyright(C) 2026 Advanced Micro Devices, Inc. All rights reserved.
// SPDX-License-Identifier: MIT

import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { act, render, screen, waitFor } from '@testing-library/react-native';
import type { ReactNode } from 'react';
import { FlatList } from 'react-native';
import { SafeAreaProvider } from 'react-native-safe-area-context';

import type { Message } from '@/api/client.types';
import { createFakeClient } from '@/api/fake';
import { GaiaClientProvider } from '@/data';
import { IDLE_TURN, updateTurn, useChatStreamStore, writeTurn } from '@/state/chatStreams';
import { ThemeProvider } from '@/ui';
import { SheetHost } from '@/ui/overlays/SheetHost';

import { ChatScreen } from './ChatScreen';
import { jumpToMessage } from './messages/jumpToMessage';
import { MessageListView } from './messages/MessageList';
import { ResourceStrip } from './header/ResourceStrip';
import { PanelBody } from './session-panel/SessionPanel';

// One call of each spied hook is one render of the component that owns it.
const mockCalls = { bubble: 0, strip: 0, panel: 0 };
jest.mock('./messages/useMessageActions', () => {
    const actual = jest.requireActual('./messages/useMessageActions');
    return { ...actual, useMessageActions: (...args: unknown[]) => (mockCalls.bubble++, actual.useMessageActions(...args)) };
});
jest.mock('./header/useLiveSpeed', () => {
    const actual = jest.requireActual('./header/useLiveSpeed');
    return { ...actual, useLiveSpeed: (...args: unknown[]) => (mockCalls.strip++, actual.useLiveSpeed(...args)) };
});
jest.mock('./session-panel/useSessionFocus', () => {
    const actual = jest.requireActual('./session-panel/useSessionFocus');
    return { ...actual, useSessionFocus: (...args: unknown[]) => (mockCalls.panel++, actual.useSessionFocus(...args)) };
});
jest.mock('react-native-keyboard-controller', () => ({
    ...jest.requireActual('react-native-keyboard-controller/jest'),
    useKeyboardState: (select: (s: { isVisible: boolean }) => unknown) => select({ isVisible: false }),
}));
jest.mock('./header', () => ({ ChatHeader: () => null }));

const CHAT = 'chat-1';
const TOKENS = 50;

const SESSION = {
    id: CHAT,
    title: 'A chat',
    created_at: '2026-11-14T00:00:00Z',
    updated_at: '2026-11-14T00:00:00Z',
    model: '',
    system_prompt: null,
    message_count: 30,
    document_ids: [],
};

function message(id: number): Message {
    return {
        id,
        session_id: CHAT,
        role: id % 2 === 1 ? 'user' : 'assistant',
        content: `Message number ${id}`,
        created_at: '2026-11-14T00:00:00Z',
        rag_sources: null,
    };
}

function wrapper(client: ReturnType<typeof createFakeClient>) {
    const queryClient = new QueryClient({ defaultOptions: { queries: { retry: false, gcTime: Infinity } } });
    const Wrap = ({ children }: { children: ReactNode }) => (
        <QueryClientProvider client={queryClient}>
            <GaiaClientProvider client={client}>
                <SafeAreaProvider initialMetrics={{ frame: { x: 0, y: 0, width: 390, height: 800 }, insets: { top: 0, left: 0, right: 0, bottom: 0 } }}>
                    <ThemeProvider>
                        <SheetHost>{children}</SheetHost>
                    </ThemeProvider>
                </SafeAreaProvider>
            </GaiaClientProvider>
        </QueryClientProvider>
    );
    return { Wrap, queryClient };
}

async function startStreaming() {
    await act(async () => writeTurn(CHAT, { ...IDLE_TURN, status: 'streaming', liveText: 'Once' }));
}

async function streamTokens() {
    for (let i = 0; i < TOKENS; i++) {
        await act(async () => updateTurn(CHAT, (turn) => ({ ...turn, liveText: `${turn.liveText} word${i}` })));
    }
}

beforeEach(() => {
    useChatStreamStore.setState({ turns: {}, resolved: {} });
    mockCalls.bubble = mockCalls.strip = mockCalls.panel = 0;
});

describe('streaming a reply', () => {
    it('re-renders no saved row while tokens arrive', async () => {
        const messages = { [CHAT]: Array.from({ length: 30 }, (_, i) => message(i + 1)) };
        const { Wrap, queryClient } = wrapper(createFakeClient({ sessions: [SESSION], messages }));
        await render(<ChatScreen sessionId={CHAT} />, { wrapper: Wrap });
        await screen.findByText('Message number 30');
        await startStreaming();
        const started = mockCalls.bubble;
        await streamTokens();
        expect(await screen.findByText(/word49/)).toBeTruthy();
        expect(mockCalls.bubble).toBe(started);
        queryClient.clear();
    }, 30_000);

    it('re-renders the resource strip only for events, not tokens', async () => {
        const { Wrap, queryClient } = wrapper(createFakeClient({ sessions: [SESSION] }));
        await render(<ResourceStrip sessionId={CHAT} onClose={jest.fn()} />, { wrapper: Wrap });
        await waitFor(() => expect(mockCalls.strip).toBeGreaterThan(0));
        await startStreaming();
        const afterStart = mockCalls.strip;
        await streamTokens();
        expect(mockCalls.strip).toBe(afterStart);
        queryClient.clear();
    }, 30_000);

    it('re-renders the session panel only for events, not tokens', async () => {
        const { Wrap, queryClient } = wrapper(createFakeClient({ sessions: [SESSION] }));
        await render(<PanelBody sessionId={CHAT} close={jest.fn()} />, { wrapper: Wrap });
        await waitFor(() => expect(mockCalls.panel).toBeGreaterThan(0));
        await startStreaming();
        const afterStart = mockCalls.panel;
        await streamTokens();
        expect(mockCalls.panel).toBe(afterStart);
        queryClient.clear();
    }, 30_000);
});

describe('jumping to an old message', () => {
    it('reaches a row outside the first window and asks again once it has drawn', async () => {
        const toOffset = jest.spyOn(FlatList.prototype, 'scrollToOffset');
        const rows = Array.from({ length: 80 }, (_, i) => message(i + 1));
        const { Wrap, queryClient } = wrapper(createFakeClient({ sessions: [SESSION] }));
        await render(<MessageListView messages={rows} sessionId={CHAT} />, { wrapper: Wrap });
        await screen.findByText('Message number 80');
        expect(screen.queryByText('Message number 2')).toBeNull();

        expect(jumpToMessage(2)).toBe(true);
        await waitFor(() => expect(toOffset.mock.calls.length).toBeGreaterThanOrEqual(2));
        expect(jumpToMessage(999)).toBe(false);
        toOffset.mockRestore();
        queryClient.clear();
    }, 30_000);
});
