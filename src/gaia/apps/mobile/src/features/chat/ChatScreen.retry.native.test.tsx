// Copyright(C) 2026 Advanced Micro Devices, Inc. All rights reserved.
// SPDX-License-Identifier: MIT

import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { act, fireEvent, render, screen, waitFor } from '@testing-library/react-native';
import { Platform } from 'react-native';
import { SafeAreaProvider } from 'react-native-safe-area-context';

import type { Message, Session } from '@/api/client.types';
import { GaiaNetworkError, GaiaUnreachableError } from '@/api/errors';
import { createFakeClient } from '@/api/fake';
import { GaiaClientProvider } from '@/data';
import { useComposerQueueStore } from '@/features/composer/composerQueue';
import { translator } from '@/i18n/useT';
import { IDLE_TURN, useChatStreamStore, writeTurn } from '@/state/chatStreams';
import { ThemeProvider } from '@/ui';
import { SheetHost } from '@/ui/overlays/SheetHost';
import { sheetStore } from '@/ui/overlays/sheetStore';

import { ChatScreen } from './ChatScreen';

jest.mock('expo-constants', () => ({ __esModule: true, default: { expoConfig: { version: 'test' } } }));
jest.mock('expo-clipboard', () => ({ setStringAsync: jest.fn(() => Promise.resolve(true)) }));
jest.mock('./header', () => ({ ChatHeader: () => null }));

const t = translator('en');
const CHAT = 'chat-1';
const QUESTION = 'What is in the report?';
const ANSWER = 'It lists the costs.';

const SESSION: Session = {
    id: CHAT,
    title: 'A chat',
    created_at: '2026-11-14T00:00:00Z',
    updated_at: '2026-11-14T00:00:00Z',
    model: '',
    system_prompt: null,
    message_count: 2,
    document_ids: [],
};

const message = (id: number, role: 'user' | 'assistant', content: string): Message => ({ id, session_id: CHAT, role, content, created_at: '2026-11-14T00:00:00Z', rag_sources: null });

type Client = ReturnType<typeof createFakeClient>;

async function mount(client: Client) {
    const queryClient = new QueryClient({ defaultOptions: { queries: { retry: false } } });
    await render(
        <QueryClientProvider client={queryClient}>
            <GaiaClientProvider client={client}>
                <SafeAreaProvider initialMetrics={{ frame: { x: 0, y: 0, width: 390, height: 800 }, insets: { top: 0, left: 0, right: 0, bottom: 0 } }}>
                    <ThemeProvider>
                        <SheetHost>
                            <ChatScreen sessionId={CHAT} />
                        </SheetHost>
                    </ThemeProvider>
                </SafeAreaProvider>
            </GaiaClientProvider>
        </QueryClientProvider>,
    );
    await screen.findByText(QUESTION);
}

const askAgain = {
    'Try again': async () => {
        await fireEvent.press(await screen.findByLabelText(t('msg.tryAgain')));
    },
    Resend: async () => {
        await fireEvent(screen.getByText(QUESTION), 'longPress');
        await fireEvent.press(await screen.findByLabelText(t('msg.resend')));
    },
};
const ways = Object.keys(askAgain) as (keyof typeof askAgain)[];

const describeNative = Platform.OS === 'web' ? describe.skip : describe;

describeNative('asking a question again', () => {
    beforeEach(() => {
        useChatStreamStore.setState({ turns: {}, resolved: {} });
        useComposerQueueStore.setState({ byChat: {}, drafts: {}, returning: [], busy: [] });
    });
    afterEach(() => act(() => sheetStore.reset()));

    it.each(ways)('%s replaces nothing when the chat has a newer exchange this phone has not shown, and says so', async (way) => {
        const messages = { [CHAT]: [message(1, 'user', QUESTION), message(2, 'assistant', ANSWER)] };
        const client = createFakeClient({ sessions: [SESSION], messages });
        // A copy, as over HTTP: the phone must not see a message before it reads the chat again.
        client.getMessages = async () => ({ messages: [...messages[CHAT]!], total: messages[CHAT]!.length });
        await mount(client);
        await screen.findByLabelText(t('msg.tryAgain'));
        messages[CHAT]!.push(message(3, 'user', 'Asked on the PC'), message(4, 'assistant', 'Answered on the PC'));
        await askAgain[way]();
        await act(async () => {});
        expect(client.deleted).toEqual([]);
        expect(client.sent).toEqual([]);
        expect(await screen.findByText(t('chatError.resendStale'))).toBeTruthy();
        expect(await screen.findByText('Answered on the PC')).toBeTruthy();
    });

    it.each(ways)('%s keeps the question in the queue when it cannot be sent', async (way) => {
        const client = createFakeClient({
            sessions: [SESSION],
            messages: { [CHAT]: [message(1, 'user', QUESTION), message(2, 'assistant', ANSWER)] },
            replies: async function* () {
                throw new GaiaNetworkError('https://pc.local', new Error('connection refused'));
            },
        });
        await mount(client);
        await askAgain[way]();
        await waitFor(() => expect(client.sent).toEqual([{ sessionId: CHAT, message: QUESTION, replaceFrom: 1 }]));
        expect(client.deleted).toEqual([]);
        await waitFor(() => expect(useComposerQueueStore.getState().byChat[CHAT]?.map((m) => [m.text, m.state])).toEqual([[QUESTION, 'failed']]));
        // The earlier exchange is back above the kept question.
        expect(await screen.findByText(ANSWER)).toBeTruthy();
        expect((await screen.findAllByText(QUESTION)).length).toBeGreaterThan(0);
        // Sending it again from the queue and failing again must not lose it either.
        await fireEvent.press(await screen.findByLabelText(t('queue.sendAgainAria', { text: QUESTION })));
        await waitFor(() => expect(client.sent.map((s) => s.message)).toEqual([QUESTION, QUESTION]));
        await waitFor(() => expect(useComposerQueueStore.getState().byChat[CHAT]?.map((m) => [m.text, m.state])).toEqual([[QUESTION, 'failed']]));
    });

    it.each(ways)('%s keeps the earlier answer when GAIA refuses the new try, and says it is still above', async (way) => {
        const messages: Record<string, Message[]> = { [CHAT]: [message(1, 'user', QUESTION), message(2, 'assistant', ANSWER)] };
        const client = createFakeClient({
            sessions: [SESSION],
            messages,
            replies: async function* () {
                // As the PC: the refused try is saved below the earlier exchange, marked as asking it again.
                messages[CHAT]!.push({ ...message(3, 'user', QUESTION), retryOf: 1 }, { ...message(4, 'assistant', 'The monthly limit was reached.'), failed: true, noAnswer: true });
                yield { type: 'done', message_id: 4, failed: true, no_answer: true, content: 'The monthly limit was reached.' } as never;
            },
        });
        await mount(client);
        await askAgain[way]();
        await waitFor(() => expect(client.sent).toEqual([{ sessionId: CHAT, message: QUESTION, replaceFrom: 1 }]));
        expect(client.deleted).toEqual([]);
        expect(await screen.findByText(ANSWER)).toBeTruthy();
        expect(await screen.findByTestId('earlier-kept')).toBeTruthy();
        expect(screen.getByText(t('msg.earlierKept'))).toBeTruthy();
    });

    it.each(ways)('%s waits, and says so, until the chat has loaded far enough to know its agent', async (way) => {
        const client = createFakeClient({ sessions: [SESSION], messages: { [CHAT]: [message(1, 'user', QUESTION), message(2, 'assistant', ANSWER)] } });
        let answer!: (session: Session) => void;
        client.getSession = () => new Promise<Session>((resolve) => (answer = resolve));
        await mount(client);
        await askAgain[way]();
        await act(async () => {});
        expect(client.deleted).toEqual([]);
        expect(client.sent).toEqual([]);
        expect(await screen.findByText(t('mobileApp.chat.stillLoading'))).toBeTruthy();
        await act(async () => answer({ ...SESSION, agent_type: 'retired-agent' }));
        await waitFor(() => expect(screen.queryByLabelText(t('msg.tryAgain'))).toBeNull());
        expect(client.deleted).toEqual([]);
    });
});

describeNative('Try again after the PC was lost during a reply', () => {
    beforeEach(() => {
        useChatStreamStore.setState({ turns: {}, resolved: {}, retrying: {} });
        useComposerQueueStore.setState({ byChat: {}, drafts: {}, returning: [], busy: [] });
    });
    afterEach(() => act(() => sheetStore.reset()));

    async function lost(running: boolean) {
        const client = createFakeClient({
            sessions: [SESSION],
            messages: { [CHAT]: [message(1, 'user', QUESTION)] },
        });
        await mount(client);
        // Only now, so opening the chat found no turn.
        let over!: () => void;
        const ended = new Promise<void>((resolve) => (over = resolve));
        client.attachToRun = async function* () {
            if (!running) return;
            yield { type: 'chunk', content: 'It lists' };
            await ended;
        };
        let answer!: () => void;
        let refuse!: () => void;
        client.getActiveRuns = () =>
            new Promise((resolve, reject) => {
                answer = () => resolve({ session_ids: running ? [CHAT] : [], queued: [], awaiting_user: {} });
                refuse = () => reject(new GaiaNetworkError('https://pc.local', new Error('connection refused')));
            });
        await act(async () => writeTurn(CHAT, { ...IDLE_TURN, error: new GaiaUnreachableError(new GaiaNetworkError('https://pc.local', new Error('reset'))) }));
        const button = async () => screen.findByTestId('try-again');
        return { client, button, over, answer: () => act(async () => answer()), refuse: () => act(async () => refuse()) };
    }
    const busy = (button: { props: Record<string, unknown> }) => !!button.props['aria-busy'] || !!(button.props.accessibilityState as { busy?: boolean } | undefined)?.busy;

    it('shows at once that it is working, then the reply the PC is still writing', async () => {
        const { client, button, over, answer } = await lost(true);
        expect(busy(await button())).toBe(false);
        await fireEvent.press(await button());
        expect(busy(await button())).toBe(true);
        await answer();
        expect(await screen.findByText(/^It lists/)).toBeTruthy();
        expect(screen.queryByTestId('try-again')).toBeNull();
        expect(screen.queryByTestId('reply-error')).toBeNull();
        expect(client.sent).toEqual([]);
        expect(useComposerQueueStore.getState().byChat[CHAT] ?? []).toEqual([]);
        await act(async () => over());
    });

    it('follows nothing once the chat is closed, and is not left working', async () => {
        const { client, button, answer } = await lost(true);
        const attach = jest.spyOn(client, 'attachToRun');
        await fireEvent.press(await button());
        await act(async () => void screen.unmount());
        await answer();
        expect(attach).not.toHaveBeenCalled();
        expect(client.sent).toEqual([]);
        expect(useChatStreamStore.getState().retrying).toEqual({});
    });

    it('says the PC cannot be reached, and can be tapped again', async () => {
        const { client, button, refuse } = await lost(false);
        const before = screen.queryAllByText(new RegExp('Can.t reach')).length;
        await fireEvent.press(await button());
        await refuse();
        expect(busy(await button())).toBe(false);
        await waitFor(() => expect(screen.queryAllByText(new RegExp('Can.t reach')).length).toBeGreaterThan(before));
        expect(client.sent).toEqual([]);
    });
});
