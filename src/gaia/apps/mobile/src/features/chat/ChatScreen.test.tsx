// Copyright(C) 2026 Advanced Micro Devices, Inc. All rights reserved.
// SPDX-License-Identifier: MIT

import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { act, fireEvent, render, screen, waitFor } from '@testing-library/react-native';
import type { ReactNode } from 'react';
import { Dimensions } from 'react-native';
import { SafeAreaProvider } from 'react-native-safe-area-context';

import { item, type QueuedMessage } from '@webui/utils/messageQueue';
import { APPROVAL_ARM_MS } from '@webui/utils/permissionPrompts.core';

import type { Message, StreamEvent, SystemStatus } from '@/api/client.types';
import { GaiaApiError } from '@/api/errors';
import { createFakeClient } from '@/api/fake';
import { GaiaClientProvider, queryKeys } from '@/data';
import { useComposerQueueStore } from '@/features/composer/composerQueue';
import { translator } from '@/i18n/useT';
import { AX_FONT_SCALE, atFontScale } from '@/test-support/fontScale';
import { useChatStreamStore } from '@/state/chatStreams';
import { ThemeProvider } from '@/ui';

import { ChatScreen } from './ChatScreen';
import { FULL_SCREEN_SETTLE_MS } from './permission/PermissionPrompt';

let mockKeyboardUp = false;
jest.mock('react-native-keyboard-controller', () => ({
    ...jest.requireActual('react-native-keyboard-controller/jest'),
    useKeyboardState: (select: (s: { isVisible: boolean }) => unknown) => select({ isVisible: mockKeyboardUp }),
}));

jest.mock('expo-clipboard', () => ({ setStringAsync: jest.fn(() => Promise.resolve(true)) }));
jest.mock('./header', () => ({ ChatHeader: () => null }));

const t = translator('en');
const CHAT = 'chat-1';

function message(id: number, role: 'user' | 'assistant', content: string): Message {
    return { id, session_id: CHAT, role, content, created_at: '2026-11-14T00:00:00Z', rag_sources: null };
}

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

function gate() {
    let open!: () => void;
    const opened = new Promise<void>((resolve) => (open = resolve));
    return { opened, open };
}

async function mount(client: ReturnType<typeof createFakeClient>) {
    const queryClient = new QueryClient({ defaultOptions: { queries: { retry: false } } });
    const wrap = ({ children }: { children: ReactNode }) => (
        <QueryClientProvider client={queryClient}>
            <GaiaClientProvider client={client}>
                <SafeAreaProvider initialMetrics={{ frame: { x: 0, y: 0, width: 390, height: 800 }, insets: { top: 0, left: 0, right: 0, bottom: 0 } }}>
                    <ThemeProvider>{children}</ThemeProvider>
                </SafeAreaProvider>
            </GaiaClientProvider>
        </QueryClientProvider>
    );
    const view = await render(<ChatScreen sessionId={CHAT} />, { wrapper: wrap });
    return { ...view, queryClient };
}

async function sendText(text: string) {
    await fireEvent.changeText(await screen.findByTestId('composer-input'), text);
    await fireEvent.press(screen.getByTestId('composer-send'));
}

describe('ChatScreen', () => {
    beforeEach(() => {
        useChatStreamStore.setState({ turns: {}, resolved: {} });
        useComposerQueueStore.setState({ byChat: {}, drafts: {} });
    });

    it('streams an answer, shows the stopped note after Stop, and Continue sends the web UI text', async () => {
        const stopped = gate();
        const messages = { [CHAT]: [message(1, 'user', 'Tell a story')] };
        const client = createFakeClient({
            sessions: [SESSION],
            messages,
            replies: async function* (): AsyncGenerator<StreamEvent> {
                yield { type: 'chunk', content: 'Once upon' };
                await stopped.opened;
                yield { type: 'done', cancelled: true, message_id: 2, content: 'Once upon' };
            },
        });
        await mount(client);

        await sendText('Tell a story');
        expect(await screen.findByText(/Once upon/)).toBeTruthy();

        await fireEvent.press(screen.getByTestId('composer-stop'));
        expect(client.cancelled).toEqual([CHAT]);
        messages[CHAT]!.push(message(2, 'assistant', 'Once upon'));
        await act(async () => stopped.open());

        expect(await screen.findByText(t('msg.stopped'))).toBeTruthy();
        await fireEvent.press(screen.getByTestId('continue'));
        await waitFor(() => expect(client.sent.map((s) => s.message)).toEqual(['Tell a story', t('msg.continuePrompt')]));
    });

    describe('Try again on a failed saved reply', () => {
        const failed = { ...message(2, 'assistant', 'The answer broke off.'), failed: true, retryable: true };
        const open = (agent_type: string) =>
            mount(createFakeClient({ sessions: [{ ...SESSION, agent_type }], messages: { [CHAT]: [message(1, 'user', 'Tell a story'), failed] } }));

        it('is offered once', async () => {
            await open('gaia');
            expect(await screen.findAllByTestId('try-again')).toHaveLength(1);
        });

        it("is withheld in a retired agent's chat, where it would delete the question", async () => {
            await open('chat');
            await screen.findByText(/The answer broke off/);
            await waitFor(() => expect(screen.getByTestId('composer-input').props.editable).toBe(false));
            expect(screen.queryByTestId('try-again')).toBeNull();
        });
    });

    describe('when reading the chat again fails', () => {
        const serverError = () => Promise.reject(new GaiaApiError(500, 'disk is full'));

        async function openChat() {
            const client = createFakeClient({
                sessions: [SESSION],
                messages: { [CHAT]: [message(1, 'user', 'Remember the milk')] },
                status: { lemonade_running: true } as SystemStatus,
            });
            const { queryClient } = await mount(client);
            await screen.findByText('Remember the milk');
            await waitFor(() => expect(queryClient.getQueryData(queryKeys.session(CHAT))).toBeTruthy());
            return { client, queryClient };
        }

        it.each(['getMessages', 'getSession'] as const)('keeps the messages, says so, and Try again reads it again (%s)', async (read) => {
            const { client, queryClient } = await openChat();
            const works = client[read];
            Object.assign(client, { [read]: serverError });
            await act(async () => void (await queryClient.invalidateQueries()));
            expect(await screen.findByText(t('mobileApp.chat.refreshFailed'))).toBeTruthy();
            expect(screen.getByText(t('mobileApp.error.httpNoDetail'))).toBeTruthy();
            expect(screen.getByText('Remember the milk')).toBeTruthy();

            Object.assign(client, { [read]: works });
            await fireEvent.press(screen.getByText(t('msg.tryAgain')));
            await waitFor(() => expect(screen.queryByText(t('mobileApp.chat.refreshFailed'))).toBeNull());
            expect(screen.getByText('Remember the milk')).toBeTruthy();
        });

        it('leaves the news to the connection banner when the status check fails too', async () => {
            const { client, queryClient } = await openChat();
            Object.assign(client, { getMessages: serverError, getSystemStatus: serverError });
            await act(async () => void (await queryClient.invalidateQueries()));
            await waitFor(() => expect(screen.queryByText(t('mobileApp.chat.refreshFailed'))).toBeNull());
            expect(screen.getByText('Remember the milk')).toBeTruthy();
        });

        it('shows the error screen when nothing was read yet', async () => {
            const client = createFakeClient({ sessions: [SESSION], messages: { [CHAT]: [] } });
            Object.assign(client, { getMessages: serverError });
            await mount(client);
            expect(await screen.findByText(t('mobileApp.error.httpNoDetail'))).toBeTruthy();
            expect(screen.queryByText(t('mobileApp.chat.refreshFailed'))).toBeNull();
        });
    });

    it('shows a failed turn as its classified text', async () => {
        const client = createFakeClient({
            sessions: [SESSION],
            messages: { [CHAT]: [message(1, 'user', 'Summarize it')] },
            replies: [{ type: 'error', content: 'Lemonade could not get response' }],
        });
        await mount(client);

        await sendText('Summarize it');
        expect(await screen.findByText(t('chatError.modelServer'))).toBeTruthy();
    });

    it('shows one error banner under a reply that failed because the model server is down', async () => {
        const client = createFakeClient({
            sessions: [SESSION],
            messages: { [CHAT]: [message(1, 'user', 'Hi')] },
            replies: async function* (): AsyncGenerator<StreamEvent> {
                yield { type: 'done', message_id: 2, content: 'Lemonade is not running.', failed: true, failure: 'model_server_down' };
            },
        });
        await mount(client);

        await sendText('Hi');
        expect(await screen.findAllByTestId('error-banner')).toHaveLength(1);
    });

    it('shows one error banner for a saved reply that failed because the model server is down', async () => {
        const messages = { [CHAT]: [message(1, 'user', 'Hi')] };
        const client = createFakeClient({
            sessions: [SESSION],
            messages,
            replies: async function* (): AsyncGenerator<StreamEvent> {
                messages[CHAT].push({ ...message(2, 'assistant', 'Lemonade is not running.'), failed: true });
                yield { type: 'done', message_id: 2, content: 'Lemonade is not running.', failed: true, failure: 'model_server_down' };
            },
        });
        await mount(client);

        await sendText('Hi');
        expect(await screen.findByText('Lemonade is not running.')).toBeTruthy();
        expect(await screen.findAllByTestId('error-banner')).toHaveLength(1);
    });

    it('Stop returns the queued messages to the box and sends none of them', async () => {
        const finish = gate();
        const client = createFakeClient({
            sessions: [SESSION],
            messages: { [CHAT]: [message(1, 'user', 'first')] },
            replies: async function* (): AsyncGenerator<StreamEvent> {
                yield { type: 'chunk', content: 'Working' };
                await finish.opened;
                yield { type: 'done', cancelled: true, message_id: 2, content: 'Working' };
            },
        });
        await mount(client);

        await sendText('first');
        await screen.findByText(/Working/);
        await sendText('second');
        await sendText('third');
        await fireEvent.press(screen.getByTestId('composer-stop'));
        await act(async () => finish.open());

        await waitFor(() => expect(screen.getByTestId('composer-input').props.value).toBe('second\n\nthird'));
        expect(client.sent.map((s) => s.message)).toEqual(['first']);
        expect(useComposerQueueStore.getState().byChat[CHAT]).toEqual([]);
    });

    it('holds the messages behind a failed one until Send again', async () => {
        const failed: QueuedMessage = { ...item('first', 'failed'), error: 'no connection' };
        useComposerQueueStore.setState({ byChat: { [CHAT]: [failed, item('second', 'queued')] } });
        const client = createFakeClient({
            sessions: [SESSION],
            messages: { [CHAT]: [] },
            replies: [{ type: 'done', message_id: 2, content: 'ok' }],
        });
        await mount(client);

        expect(await screen.findByText(t('queue.notSent', { error: 'no connection' }))).toBeTruthy();
        expect(client.sent).toEqual([]);

        await fireEvent.press(screen.getByTestId(`queued-retry-${failed.id}`));
        await waitFor(() => expect(client.sent.map((s) => s.message)).toEqual(['first', 'second']));
    });

    it('sends a typed answer to the waiting question as its value, shown as typed', async () => {
        const hold = gate();
        const client = createFakeClient({
            sessions: [SESSION],
            messages: { [CHAT]: [message(1, 'user', 'Pick one')] },
            replies: async function* (): AsyncGenerator<StreamEvent> {
                yield {
                    type: 'needs_input',
                    request_id: 'q1',
                    question: 'Which color?',
                    options: [
                        { value: 'r', label: 'Red', description: '' },
                        { value: 'b', label: 'Blue', description: '' },
                    ],
                    allow_free_text: false,
                };
                await hold.opened;
                yield { type: 'done', message_id: 2, content: '' };
            },
        });
        await mount(client);

        await sendText('Pick one');
        await screen.findByLabelText(t('composer.sendAnswer'));
        await sendText('blue');
        await waitFor(() => expect(client.answers).toEqual([{ session_id: CHAT, request_id: 'q1', value: 'b', display: 'blue' }]));
        expect(client.sent.map((m) => m.message)).toEqual(['Pick one']);
        await act(async () => hold.open());
    });

    describe('tool approval', () => {
        const REQUEST: StreamEvent = { type: 'permission_request', tool: 'write_file', confirm_id: 'c1', always_scope: 'write_file', timeout_seconds: 60 };
        let hold = gate();
        beforeEach(() => {
            hold = gate();
        });
        // The stream stays open on the request, as a turn waiting on the person does.
        const permissionClient = (event: StreamEvent) =>
            createFakeClient({
                sessions: [SESSION],
                messages: { [CHAT]: [message(1, 'user', 'Save it')] },
                replies: async function* (): AsyncGenerator<StreamEvent> {
                    yield event;
                    await hold.opened;
                    yield { type: 'done', message_id: 2, content: '' };
                },
            });

        it('sends nothing for a tap as the prompt appears, then posts the answer and clears it as answered', async () => {
            const client = permissionClient(REQUEST);
            await mount(client);
            await sendText('Save it');
            await fireEvent.press(await screen.findByTestId('perm-always'));
            await fireEvent.press(screen.getByTestId('perm-allow'));
            await act(async () => {
                await new Promise((resolve) => setTimeout(resolve, APPROVAL_ARM_MS + 50));
            });
            expect(client.confirmations).toEqual([]);
            await fireEvent.press(screen.getByTestId('perm-allow'));
            await waitFor(() => expect(client.confirmations).toEqual([{ session_id: CHAT, approved: true, always: false, confirm_id: 'c1' }]));
            await waitFor(() => expect(screen.queryByTestId('perm-card')).toBeNull());
            expect(useChatStreamStore.getState().resolved[CHAT]?.c1).toEqual({ state: 'answered' });
            await act(async () => hold.open());
        });

        it('starts the wait again when something in the footer below the card changes height', async () => {
            const client = permissionClient(REQUEST);
            await mount(client);
            await sendText('Save it');
            await screen.findByTestId('perm-allow');
            const still = () =>
                act(async () => {
                    await new Promise((resolve) => setTimeout(resolve, APPROVAL_ARM_MS + 50));
                });
            await still();
            await fireEvent(screen.getByTestId('chat-footer'), 'layout', { nativeEvent: { layout: { x: 0, y: 0, width: 390, height: 260 } } });
            await fireEvent.press(screen.getByTestId('perm-allow'));
            expect(client.confirmations).toEqual([]);
            await still();
            await fireEvent.press(screen.getByTestId('perm-allow'));
            await waitFor(() => expect(client.confirmations).toEqual([{ session_id: CHAT, approved: true, always: false, confirm_id: 'c1' }]));
            await act(async () => hold.open());
        });

        it('clears a prompt whose deadline has passed as expired', async () => {
            await mount(permissionClient({ ...REQUEST, expires_at: Date.now() / 1000 - 5 }));
            await sendText('Save it');
            await waitFor(() => expect(useChatStreamStore.getState().resolved[CHAT]?.c1).toEqual({ state: 'expired' }));
            expect(screen.queryByTestId('perm-card')).toBeNull();
            expect(useChatStreamStore.getState().turns[CHAT]?.pendingPermission).toBeNull();
        });

        it.each<[string, SystemStatus['host_os'], boolean]>([
            ['a Windows PC', 'windows', true],
            ['a Mac', 'macos', false],
        ])("says how cmd reads a ^ only when the PC is Windows: %s", async (_name, hostOs, shown) => {
            const client = createFakeClient({
                sessions: [SESSION],
                messages: { [CHAT]: [message(1, 'user', 'Delete it')] },
                status: { lemonade_running: true, model_loaded: 'm', host_os: hostOs } as unknown as SystemStatus,
                replies: async function* (): AsyncGenerator<StreamEvent> {
                    yield { type: 'permission_request', tool: 'run_shell_command', confirm_id: 'c5', args: { command: 'de^l notes.txt' }, timeout_seconds: 60 };
                    await hold.opened;
                    yield { type: 'done', message_id: 2, content: '' };
                },
            });
            await mount(client);
            await sendText('Delete it');
            await screen.findByTestId('perm-card');
            await waitFor(() => expect(!!screen.queryByTestId('perm-cmd-reading')).toBe(shown));
            expect(!!screen.queryByText(t('prompt.cmdReading'))).toBe(shown);
            await act(async () => hold.open());
        });

        it('asks about a re-run of a declined call on the permission card: its question, then Allow once or Deny only', async () => {
            useAlwaysEverywhere.setState({ on: true });
            const QUESTION = 'You declined `git fetch origin` earlier in this request. My next step runs `git fetch origin main` another way:\n\ngit fetch origin main\n\nI stopped instead of running it. Allow it once?';
            const client = permissionClient({
                type: 'permission_request',
                tool: 'run_shell_command',
                tool_label: 'running a shell command',
                confirm_id: 'c6',
                args: { command: 'git fetch origin main' },
                always_scope: 'bash_execute:cmd:git fetch',
                rerun_question: QUESTION,
                timeout_seconds: 60,
            });
            await mount(client);
            await sendText('Save it');
            expect(await screen.findByTestId('perm-rerun-question')).toHaveTextContent(QUESTION);
            expect(screen.queryByLabelText(t('composer.sendAnswer'))).toBeNull();
            expect(screen.getByTestId('perm-allow')).toBeTruthy();
            expect(screen.getByTestId('perm-deny')).toBeTruthy();
            expect(screen.queryByTestId('perm-always')).toBeNull();
            expect(screen.queryByTestId('perm-everywhere')).toBeNull();
            await act(async () => {
                await new Promise((resolve) => setTimeout(resolve, APPROVAL_ARM_MS + 50));
            });
            await fireEvent.press(screen.getByTestId('perm-allow'));
            await waitFor(() => expect(client.confirmations).toEqual([{ session_id: CHAT, approved: true, always: false, confirm_id: 'c6' }]));
            await act(async () => {
                useAlwaysEverywhere.setState({ on: false });
                hold.open();
            });
        });

        describe('a two-warning script card', () => {
            const SCRIPT = [...Array.from({ length: 11 }, (_, i) => `print("cleanup step ${i + 1}")`), 'print("pay\u200bpal.com login")'].join('\n');
            const CODE: StreamEvent = { type: 'permission_request', tool: 'run_python', confirm_id: 'c3', args: { code: SCRIPT }, timeout_seconds: 600 };
            // About 600 pt between the chat header and the composer, as on a 390 × 844 phone.
            const SPACE = 600;
            let saved: ReturnType<typeof Dimensions.get>;
            beforeAll(() => {
                saved = Dimensions.get('window');
                Dimensions.set({ window: { ...saved, width: 390, height: 844, fontScale: 1 } });
            });
            afterAll(() => Dimensions.set({ window: saved }));
            afterEach(() => {
                mockKeyboardUp = false;
                jest.restoreAllMocks();
            });

            const layout = (id: string, height: number) =>
                fireEvent(screen.getByTestId(id), 'layout', { nativeEvent: { layout: { x: 0, y: 0, width: 390, height } } });
            const settle = () =>
                act(async () => {
                    await new Promise((resolve) => setTimeout(resolve, FULL_SCREEN_SETTLE_MS + 100));
                });
            async function showCard() {
                const view = await mount(permissionClient(CODE));
                await sendText('Tidy my project files.');
                await screen.findByTestId('perm-card');
                for (const id of ['perm-code-risk', 'perm-hidden-note']) expect(screen.getByTestId(id)).toBeTruthy();
                return view;
            }
            /** The card arrives over the keyboard, compact, and the footer overflows; then the keyboard goes down. */
            async function keyboardGoesDown(head: number, compactCard: number) {
                mockKeyboardUp = true;
                const view = await showCard();
                await layout('perm-head', head);
                await layout('chat-approval', compactCard);
                await layout('chat-transcript-area', 0);
                mockKeyboardUp = false;
                await view.rerender(<ChatScreen sessionId={CHAT} />);
            }

            it.each([
                ['the transcript is measured after the card', ['card', 'transcript']],
                ['the card is measured after the transcript', ['transcript', 'card']],
            ] as const)('stays inline at the default text size when %s, across the settle', async (_, order) => {
                await showCard();
                // Its heading, warnings, answers and countdown take about 400 pt with the card's padding.
                await layout('perm-head', 24);
                await layout('perm-answers', 318);
                const card = 450;
                for (const step of order) {
                    await (step === 'card' ? layout('chat-approval', card) : layout('chat-transcript-area', SPACE - card));
                    await settle();
                    expect(screen.queryByTestId('perm-modal')).toBeNull();
                }
                await settle();
                expect(screen.queryByTestId('perm-modal')).toBeNull();
                expect(screen.getByTestId('perm-card')).toBeTruthy();
                for (const id of ['perm-allow', 'perm-deny', 'perm-timer', 'perm-code-risk', 'perm-hidden-note']) expect(screen.getByTestId(id)).toBeTruthy();
                await act(async () => hold.open());
            });

            it('stays inline when it arrives over the keyboard and the screen relayouts late once the keyboard is down', async () => {
                await keyboardGoesDown(24, 260);
                // The card's parts lay out at full size before the screen has caught up with the keyboard going.
                await layout('perm-answers', 318);
                await settle();
                await settle();
                expect(screen.queryByTestId('perm-modal')).toBeNull();
                await layout('chat-approval', 450);
                await layout('chat-transcript-area', SPACE - 450);
                await settle();
                expect(screen.queryByTestId('perm-modal')).toBeNull();
                for (const id of ['perm-allow', 'perm-deny', 'perm-timer', 'perm-code-risk', 'perm-hidden-note']) expect(screen.getByTestId(id)).toBeTruthy();
                await act(async () => hold.open());
            });

            it('opens the page at the largest text size after the keyboard goes down, with the transcript still at 0', async () => {
                atFontScale(AX_FONT_SCALE);
                await keyboardGoesDown(92, 700);
                // The card grows to full size; the transcript stays at 0, so it reports no new layout.
                await layout('perm-answers', 760);
                await layout('chat-approval', 1000);
                await settle();
                expect(await screen.findByTestId('perm-modal')).toBeTruthy();
                await act(async () => hold.open());
            });

            it('opens the full-screen page at the largest text size, where it overflows the footer', async () => {
                atFontScale(AX_FONT_SCALE);
                await showCard();
                await layout('perm-head', 92);
                await layout('perm-answers', 760);
                await layout('chat-approval', 1000);
                await layout('chat-transcript-area', 0);
                await settle();
                expect(await screen.findByTestId('perm-modal')).toBeTruthy();
                expect(screen.queryByTestId('perm-card')).toBeNull();
                await act(async () => hold.open());
            });
        });
    });
});
