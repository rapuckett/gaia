// Copyright(C) 2026 Advanced Micro Devices, Inc. All rights reserved.
// SPDX-License-Identifier: MIT

import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { act, fireEvent, render, screen, waitFor } from '@testing-library/react-native';
import type { ReactNode } from 'react';
import { View } from 'react-native';
import { SafeAreaProvider } from 'react-native-safe-area-context';

import type { Message, StreamEvent } from '@/api/client.types';
import { GaiaApiError, GaiaNetworkError } from '@/api/errors';
import { createFakeClient } from '@/api/fake';
import { GaiaClientProvider } from '@/data';
import { useComposerQueueStore } from '@/features/composer/composerQueue';
import { QUEUE_BUSY_WAIT_MS } from '@webui/utils/messageQueue';
import { useChatStreamStore } from '@/state/chatStreams';
import { useResearchStore } from '@/state/research';
import { ThemeProvider } from '@/ui';
import { SheetHost } from '@/ui/overlays/SheetHost';

import { ChatScreen } from './ChatScreen';

jest.mock('expo-clipboard', () => ({ setStringAsync: jest.fn(() => Promise.resolve(true)) }));
jest.mock('./header', () => ({ ChatHeader: () => null }));

const CHAT = 'chat-1';

const SESSION = {
    id: CHAT,
    title: 'A chat',
    created_at: '2026-11-14T00:00:00Z',
    updated_at: '2026-11-14T00:00:00Z',
    model: '',
    system_prompt: null,
    message_count: 1,
    document_ids: [],
};

const message = (id: number, role: 'user' | 'assistant', content: string): Message => ({ id, session_id: CHAT, role, content, created_at: '2026-11-14T00:00:00Z', rag_sources: null });

const advance = (ms: number) => act(async () => void (await jest.advanceTimersByTimeAsync(ms)));

/** A reply runs, one message is queued behind it, then the PC goes away mid-reply. */
async function queuedThenPcGone() {
    let drop!: () => void;
    const dropped = new Promise<void>((resolve) => (drop = resolve));
    let pcUp = true;
    const client = createFakeClient({
        sessions: [SESSION],
        messages: { [CHAT]: [message(1, 'user', 'first')] },
        replies: async function* (text: string): AsyncGenerator<StreamEvent> {
            if (!pcUp) throw new GaiaNetworkError('https://pc.local', new Error('connection refused'));
            yield { type: 'chunk', content: `Working on ${text}` };
            if (text === 'Fourth one.') {
                await dropped;
                throw new GaiaNetworkError('https://pc.local', new Error('connection reset'));
            }
            yield { type: 'done', message_id: 9, content: 'ok' };
        },
    });
    const queryClient = new QueryClient({ defaultOptions: { queries: { retry: false, gcTime: Infinity } } });
    const wrapper = ({ children }: { children: ReactNode }) => (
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
    await render(<ChatScreen sessionId={CHAT} />, { wrapper });

    const type = async (text: string) => {
        await fireEvent.changeText(await screen.findByTestId('composer-input'), text);
        await fireEvent.press(screen.getByTestId('composer-send'));
    };
    await type('Fourth one.');
    await screen.findByText(/Working on Fourth one/);
    await type('Fifth one.');
    pcUp = false;
    await act(async () => drop());
    await advance(0);
    // It is Not sent once the chat, read again, shows the PC doesn't have it.
    await waitFor(() => expect(useComposerQueueStore.getState().byChat[CHAT]).toEqual([expect.objectContaining({ text: 'Fifth one.', state: 'failed' })]));
    const queued = useComposerQueueStore.getState().byChat[CHAT]![0]!;
    return {
        client,
        queued,
        pcBack: () => {
            pcUp = true;
        },
        teardown: () => {
            screen.unmount();
            queryClient.clear();
        },
    };
}

/** A reply runs with one message queued behind it; the reply ends when told, and `queuedReply` answers each try of the queued one. */
async function queuedBehindReply(queuedReply: (attempt: number) => AsyncGenerator<StreamEvent>) {
    let end!: () => void;
    const ended = new Promise<void>((resolve) => (end = resolve));
    let attempts = 0;
    const client = createFakeClient({
        sessions: [SESSION],
        messages: { [CHAT]: [message(1, 'user', 'first')] },
        replies: async function* (text: string): AsyncGenerator<StreamEvent> {
            if (text !== 'Fourth one.') {
                attempts += 1;
                yield* queuedReply(attempts);
                return;
            }
            yield { type: 'chunk', content: 'Working on Fourth one' };
            await ended;
            yield { type: 'done', message_id: 2, content: 'Working on Fourth one' };
        },
    });
    const queryClient = new QueryClient({ defaultOptions: { queries: { retry: false, gcTime: Infinity } } });
    const wrapper = ({ children }: { children: ReactNode }) => (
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
    await render(<ChatScreen sessionId={CHAT} />, { wrapper });
    const type = async (text: string) => {
        await fireEvent.changeText(await screen.findByTestId('composer-input'), text);
        await fireEvent.press(screen.getByTestId('composer-send'));
    };
    await type('Fourth one.');
    await screen.findByText(/Working on Fourth one/);
    await type('Fifth one.');
    const queued = useComposerQueueStore.getState().byChat[CHAT]![0]!;
    return {
        client,
        queued,
        endReply: async () => {
            await act(async () => end());
            await advance(0);
        },
        attempts: () => attempts,
        teardown: () => {
            screen.unmount();
            queryClient.clear();
        },
    };
}

const states = () => (useComposerQueueStore.getState().byChat[CHAT] ?? []).map((m) => m.state);

describe('ChatScreen: a queued message when the PC goes away', () => {
    beforeEach(() => {
        jest.useFakeTimers();
        useChatStreamStore.setState({ turns: {}, resolved: {} });
        useComposerQueueStore.setState({ byChat: {}, drafts: {}, returning: [], busy: [] });
        useResearchStore.setState({ research: {} });
    });
    afterEach(() => jest.useRealTimers());

    it('shows the message as Not sent with Send again, instead of losing it', async () => {
        const { queued, teardown } = await queuedThenPcGone();
        expect(await screen.findByTestId(`queued-${queued.id}`)).toBeTruthy();
        expect(screen.getByText('Fifth one.')).toBeTruthy();
        expect(screen.getAllByText(/Not sent/).length).toBeGreaterThan(0);
        expect(screen.getByTestId(`queued-retry-${queued.id}`)).toBeTruthy();
        expect(screen.getByTestId(`queued-remove-${queued.id}`)).toBeTruthy();
        teardown();
    });

    it('sends nothing by itself once the PC is back, and Send again sends exactly the queued text', async () => {
        const { client, queued, pcBack, teardown } = await queuedThenPcGone();
        await screen.findByTestId(`queued-retry-${queued.id}`);
        const before = client.sent.length;
        pcBack();
        await advance(60_000);
        expect(client.sent.length).toBe(before);
        expect(screen.getByTestId(`queued-${queued.id}`)).toBeTruthy();

        await fireEvent.press(screen.getByTestId(`queued-retry-${queued.id}`));
        await waitFor(() => expect(client.sent.at(-1)?.message).toBe('Fifth one.'));
        expect(client.sent.length).toBe(before + 1);
        await waitFor(() => expect(useComposerQueueStore.getState().byChat[CHAT] ?? []).toEqual([]));
        await waitFor(() => expect(screen.queryByTestId('composer-stop')).toBeNull());
        await advance(5_000);
        teardown();
    });

    it('can remove the message while it waits', async () => {
        const { client, queued, pcBack, teardown } = await queuedThenPcGone();
        await fireEvent.press(await screen.findByTestId(`queued-remove-${queued.id}`));
        expect(useComposerQueueStore.getState().byChat[CHAT] ?? []).toEqual([]);
        const before = client.sent.length;
        pcBack();
        await advance(60_000);
        expect(client.sent.length).toBe(before);
        teardown();
    });
});

describe('ChatScreen: a queued message whose send never settles on its own', () => {
    beforeEach(() => {
        jest.useFakeTimers();
        useChatStreamStore.setState({ turns: {}, resolved: {} });
        useComposerQueueStore.setState({ byChat: {}, drafts: {}, returning: [], busy: [] });
        useResearchStore.setState({ research: {} });
    });
    afterEach(() => jest.useRealTimers());

    it('shows Not sent when the chat closes mid-send, and Send again works once it is open again', async () => {
        const never = new Promise<never>(() => undefined);
        const { client, queued, endReply, teardown } = await queuedBehindReply(async function* (attempt) {
            if (attempt === 1) await never;
            yield { type: 'chunk', content: 'Fifth reply' };
            yield { type: 'done', message_id: 4, content: 'Fifth reply' };
        });
        await endReply();
        await waitFor(() => expect(states()).toEqual(['starting']));
        await screen.rerender(<View />);
        await advance(0);
        expect(states()).toEqual(['failed']);

        await screen.rerender(<ChatScreen sessionId={CHAT} />);
        await fireEvent.press(await screen.findByTestId(`queued-retry-${queued.id}`));
        await waitFor(() => expect(states()).toEqual([]));
        expect(client.sent.filter((s) => s.message === 'Fifth one.')).toHaveLength(2);
        await waitFor(() => expect(screen.queryByTestId('composer-stop')).toBeNull());
        await advance(5_000);
        teardown();
    });
});

describe('ChatScreen: a queued message the chat refuses as busy', () => {
    beforeEach(() => {
        jest.useFakeTimers();
        useChatStreamStore.setState({ turns: {}, resolved: {} });
        useComposerQueueStore.setState({ byChat: {}, drafts: {}, returning: [], busy: [] });
        useResearchStore.setState({ research: {} });
    });
    afterEach(() => jest.useRealTimers());

    it('waits and tries again, as the PC does, and sends it once with no Not sent row', async () => {
        const { client, queued, endReply, attempts, teardown } = await queuedBehindReply(async function* (attempt) {
            if (attempt === 1) throw new GaiaApiError(409, 'The chat is busy.');
            yield { type: 'chunk', content: 'Fifth reply' };
            yield { type: 'done', message_id: 4, content: 'Fifth reply' };
        });
        const seen = new Set<string>();
        const unsubscribe = useComposerQueueStore.subscribe(() => states().forEach((s) => seen.add(s)));
        await endReply();
        await waitFor(() => expect(attempts()).toBe(1));
        await waitFor(() => expect(states()).toEqual(['queued']));
        expect(await screen.findByText('GAIA is still busy in this chat. Trying again in a few seconds.')).toBeTruthy();
        expect(screen.queryByTestId(`queued-retry-${queued.id}`)).toBeNull();

        await advance(QUEUE_BUSY_WAIT_MS);
        await waitFor(() => expect(states()).toEqual([]));
        expect(attempts()).toBe(2);
        expect(client.sent.filter((s) => s.message === 'Fifth one.')).toHaveLength(2);
        expect(seen.has('failed')).toBe(false);
        unsubscribe();
        await waitFor(() => expect(screen.queryByTestId('composer-stop')).toBeNull());
        await advance(5_000);
        teardown();
    });
});
