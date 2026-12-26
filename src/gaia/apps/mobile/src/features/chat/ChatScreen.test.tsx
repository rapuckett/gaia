// Copyright(C) 2026 Advanced Micro Devices, Inc. All rights reserved.
// SPDX-License-Identifier: MIT

import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { act, fireEvent, render, screen, waitFor } from '@testing-library/react-native';
import type { ReactNode } from 'react';
import { AppState, Dimensions, Platform } from 'react-native';
import { SafeAreaProvider } from 'react-native-safe-area-context';

import { CUT_OFF_NOTICE_TEXT } from '@webui/utils/constants';
import { item, type QueuedMessage } from '@webui/utils/messageQueue';
import { APPROVAL_ARM_MS } from '@webui/utils/permissionPrompts.core';

import type { ConnectorListEntry } from '@webui/types';

import type { Message, StreamEvent, SystemStatus } from '@/api/client.types';
import { createFakeClient } from '@/api/fake';
import { GaiaClientProvider } from '@/data';
import { useComposerQueueStore } from '@/features/composer/composerQueue';
import { translator } from '@/i18n/useT';
import { AX_FONT_SCALE, atFontScale } from '@/test-support/fontScale';
import { useAlwaysEverywhere } from '@/state/alwaysEverywhere';
import { useChatStreamStore } from '@/state/chatStreams';
import { useResearchStore } from '@/state/research';
import { ThemeProvider } from '@/ui';
import { SheetHost } from '@/ui/overlays/SheetHost';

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
                    <ThemeProvider>
                        <SheetHost>{children}</SheetHost>
                    </ThemeProvider>
                </SafeAreaProvider>
            </GaiaClientProvider>
        </QueryClientProvider>
    );
    return render(<ChatScreen sessionId={CHAT} />, { wrapper: wrap });
}

async function sendText(text: string) {
    await fireEvent.changeText(await screen.findByTestId('composer-input'), text);
    await fireEvent.press(screen.getByTestId('composer-send'));
}

describe('ChatScreen', () => {
    beforeEach(() => {
        useChatStreamStore.setState({ turns: {}, resolved: {} });
        useComposerQueueStore.setState({ byChat: {}, drafts: {}, returning: [] });
        useResearchStore.setState({ research: {} });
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
        // A full stream, Stop and Continue; under a loaded parallel run it can pass jest's 5 s default.
    }, 20_000);

    describe('a reply cut off by a restart', () => {
        const RECORD =
            'Before it stopped, it ran these commands, and what they started may still be running:\n\n```text\n$ armada code start .\nStarted run u2sr\n```';
        const TOOLS = 'Before it stopped, it had started these tools: run_shell_command.';
        const cutOff = (content: string): Message => ({
            ...message(2, 'assistant', content),
            agentSteps: [{ id: 1, type: 'tool', label: 'Using run_shell_command', tool: 'run_shell_command', active: false, success: true, timestamp: 1 }],
        } as Message);

        it('that ran commands says so, offers Continue beside Try again, and Continue sends the web UI text', async () => {
            const client = createFakeClient({
                sessions: [SESSION],
                messages: { [CHAT]: [message(1, 'user', 'Hunt'), cutOff(`Starting.\n\n${RECORD}\n\n${TOOLS}\n\n${CUT_OFF_NOTICE_TEXT.interrupted}`)] },
                replies: [{ type: 'done', message_id: 3, content: 'ok' }],
            });
            await mount(client);
            expect(await screen.findByText(new RegExp(t('msg.cutOff.ranCommands').slice(0, 30)))).toBeTruthy();
            expect(screen.getByTestId('try-again')).toBeTruthy();
            expect(screen.queryByText(/\$ armada code start/)).toBeNull();
            await fireEvent.press(screen.getByTestId('continue'));
            await waitFor(() => expect(client.sent.map((s) => s.message)).toEqual([t('msg.continuePrompt')]));
        });

        it('that ran nothing keeps the old note and offers no Continue', async () => {
            await mount(
                createFakeClient({ sessions: [SESSION], messages: { [CHAT]: [message(1, 'user', 'Hunt'), message(2, 'assistant', `Partial.\n\n${CUT_OFF_NOTICE_TEXT.interrupted}`)] } }),
            );
            expect(await screen.findByTestId('try-again')).toBeTruthy();
            expect(screen.queryByTestId('continue')).toBeNull();
            expect(screen.queryByText(new RegExp(t('msg.cutOff.ranCommands').slice(0, 30)))).toBeNull();
        });
    });

    it('sends the typed text as a /research turn while Research is on from the + menu', async () => {
        const client = createFakeClient({
            sessions: [SESSION],
            messages: { [CHAT]: [message(1, 'user', 'Hi')] },
            replies: async function* (): AsyncGenerator<StreamEvent> {
                yield { type: 'done', message_id: 2, content: 'ok' };
            },
        });
        await mount(client);
        await fireEvent.press(await screen.findByTestId('composer-attach', { includeHiddenElements: true }));
        await fireEvent.press(await screen.findByTestId('composer-menu-research', { includeHiddenElements: true }));
        await fireEvent.press(screen.getByText('Cancel', { includeHiddenElements: true }));
        expect(await screen.findByTestId('research-chip')).toBeTruthy();
        await sendText('EU AI Act');
        await waitFor(() => expect(client.sent.map((s) => s.message)).toEqual(['/research EU AI Act']));
    });

    it('shows a failed turn as its classified text and Try again asks again in its place', async () => {
        const messages = { [CHAT]: [message(1, 'user', 'Summarize it')] };
        let attempt = 0;
        const client = createFakeClient({
            sessions: [SESSION],
            messages,
            replies: async function* (): AsyncGenerator<StreamEvent> {
                attempt += 1;
                if (attempt === 1) yield { type: 'error', content: 'Lemonade could not get response' };
                else yield { type: 'done', message_id: 3, content: 'Done.' };
            },
        });
        await mount(client);

        await sendText('Summarize it');
        expect(await screen.findByText(t('chatError.modelServer'))).toBeTruthy();

        await fireEvent.press(await screen.findByTestId('try-again'));
        await waitFor(() => expect(client.sent.map((s) => s.message)).toEqual(['Summarize it', 'Summarize it']));
        expect(client.sent[1]?.replaceFrom).toBe(1);
        expect(client.deleted).toEqual([]);
    });

    it('shows the model-server-down notice under a failed reply', async () => {
        const client = createFakeClient({
            sessions: [SESSION],
            messages: { [CHAT]: [message(1, 'user', 'Hi')] },
            replies: async function* (): AsyncGenerator<StreamEvent> {
                yield { type: 'done', message_id: 2, content: 'Lemonade is not running.', failed: true, failure: 'model_server_down' };
            },
        });
        await mount(client);

        await sendText('Hi');
        expect(await screen.findByTestId('server-down-notice')).toBeTruthy();
        expect(screen.queryByTestId('error-banner')).toBeNull();
    });

    it('shows the model-server-down fix as the saved failed reply\'s only failure surface', async () => {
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
        expect(await screen.findByTestId('server-down-notice')).toBeTruthy();
        expect(await screen.findByText('Lemonade is not running.')).toBeTruthy();
        expect(screen.queryByTestId('error-banner')).toBeNull();
    });

    it('keeps the sent message above a failed turn\'s card and Try again', async () => {
        const client = createFakeClient({
            sessions: [SESSION],
            messages: { [CHAT]: [message(1, 'user', 'hello'), { ...message(2, 'assistant', 'Lemonade is not running.'), failed: true }] },
        });
        await mount(client);

        let list = (await screen.findByText('hello')).parent;
        while (list && list.props.keyboardDismissMode === undefined) list = list.parent;
        expect(await screen.findByTestId('try-again')).toBeTruthy();
        expect(screen.getByText('Lemonade is not running.')).toBeTruthy();
        expect(list?.props.keyboardDismissMode).toBe(Platform.OS === 'ios' ? 'interactive' : 'on-drag');
        expect(list?.props.keyboardShouldPersistTaps).toBe('handled');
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

    it('Stop then switching chats sends nothing in the background and restores the queue as the draft on return', async () => {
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
        const view = await mount(client);
        await sendText('first');
        await screen.findByText(/Working/);
        await sendText('second');
        await fireEvent.press(screen.getByTestId('composer-stop'));
        await view.unmount();
        await act(async () => finish.open());
        expect(client.sent.map((s) => s.message)).toEqual(['first']);
        expect(useComposerQueueStore.getState().byChat[CHAT]?.map((m) => m.text)).toEqual(['second']);

        await mount(client);
        await waitFor(() => expect(screen.getByTestId('composer-input').props.value).toBe('second'));
        expect(client.sent.map((s) => s.message)).toEqual(['first']);
        expect(useComposerQueueStore.getState().byChat[CHAT]).toEqual([]);
    });

    it('shows queue.restoreDraftFailed when the draft cannot be saved, and sends nothing', async () => {
        useComposerQueueStore.setState({ byChat: { [CHAT]: [item('second', 'queued')] }, returning: [CHAT] });
        const store = useComposerQueueStore;
        const real = store.setState.bind(store);
        const spy = jest.spyOn(store, 'setState').mockImplementation(((arg: unknown) => {
            if (typeof arg === 'function') {
                const probe = (arg as (s: ReturnType<typeof store.getState>) => Record<string, unknown>)(store.getState());
                if (probe.drafts && probe.byChat) throw new Error('full');
            }
            return real(arg as never);
        }) as never);
        const client = createFakeClient({ sessions: [SESSION], messages: { [CHAT]: [] }, replies: [{ type: 'done', message_id: 2, content: 'ok' }] });
        await mount(client);
        expect(await screen.findByText(t('queue.restoreDraftFailed'))).toBeTruthy();
        spy.mockRestore();
        expect(client.sent).toEqual([]);
        expect(useComposerQueueStore.getState().byChat[CHAT]?.map((m) => m.text)).toEqual(['second']);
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

        expect(await screen.findByText(t('queue.notSentBare'))).toBeTruthy();
        expect(screen.getByText('no connection')).toBeTruthy();
        expect(client.sent).toEqual([]);

        await fireEvent.press(screen.getByTestId(`queued-retry-${failed.id}`));
        await waitFor(() => expect(client.sent.map((s) => s.message)).toEqual(['first', 'second']));
    });

    it('offers Ask again for a Connect card once its account is connected, and tells the person to connect on the PC', async () => {
        const card = { render: 'connect_account', data: { kind: 'connect_account', providers: ['google'] } };
        const reply = { ...message(2, 'assistant', 'I need access to your mailbox first.'), cards: [card] };
        const connected = { id: 'google', display_name: 'Google', configured: true } as ConnectorListEntry;
        await mount(createFakeClient({ sessions: [SESSION], messages: { [CHAT]: [message(1, 'user', 'Check my mail'), reply] }, connectors: [connected] }));

        expect(await screen.findByTestId('card-connect-account')).toBeTruthy();
        expect(await screen.findByText(t('mobileApp.connectorRetry.askAgain'))).toBeTruthy();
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
            jest.useFakeTimers();
            hold = gate();
        });
        // The turn ends on this clock, or the chat's next send would find it still running.
        const endTurn = () =>
            act(async () => {
                hold.open();
                await jest.advanceTimersByTimeAsync(1000);
            });
        afterEach(async () => {
            await endTurn();
            jest.useRealTimers();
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
                jest.advanceTimersByTime(APPROVAL_ARM_MS + 50);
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
                    jest.advanceTimersByTime(APPROVAL_ARM_MS + 50);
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

        it('notes on the waiting card that Full access starts from the next step', async () => {
            await mount(permissionClient(REQUEST));
            await sendText('Save it');
            await screen.findByTestId('perm-card');
            await waitFor(() => expect(screen.queryByTestId('perm-full-pending')).toBeNull());
            await fireEvent.press(screen.getByTestId('permission-chip'));
            await fireEvent.press(await screen.findByTestId('permission-full_access'));
            await fireEvent.press(await screen.findByText(t('env.turnOn')));
            await screen.findByTestId('permission-pending');
            await fireEvent.press(screen.getByTestId('permission-cancel'));
            expect(await screen.findByTestId('perm-full-pending')).toBeTruthy();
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
            ['a PC that has not said', undefined, true],
        ])("says how cmd reads a ^ unless the PC is known not to be Windows: %s", async (_name, hostOs, shown) => {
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
                jest.advanceTimersByTime(APPROVAL_ARM_MS + 50);
            });
            await fireEvent.press(screen.getByTestId('perm-allow'));
            await waitFor(() => expect(client.confirmations).toEqual([{ session_id: CHAT, approved: true, always: false, confirm_id: 'c6' }]));
            await act(async () => {
                useAlwaysEverywhere.setState({ on: false });
                hold.open();
            });
        });

        describe('Keep for every chat', () => {
            afterEach(() => act(() => useAlwaysEverywhere.setState({ on: false })));
            const still = () =>
                act(async () => {
                    jest.advanceTimersByTime(APPROVAL_ARM_MS + 50);
                });

            it("ticked, Always allow says every chat and sends the PC's everywhere body", async () => {
                const client = permissionClient(REQUEST);
                await mount(client);
                await sendText('Save it');
                await screen.findByTestId('perm-everywhere');
                await still();
                await fireEvent.press(screen.getByTestId('perm-everywhere'));
                expect(screen.getByRole('checkbox', { name: t('prompt.everywhere'), checked: true })).toBeTruthy();
                expect(screen.getByTestId('perm-always')).toHaveTextContent(/in every chat/);
                expect(useAlwaysEverywhere.getState().on).toBe(true);
                await still();
                await fireEvent.press(screen.getByTestId('perm-always'));
                await waitFor(() =>
                    expect(client.confirmations).toEqual([{ session_id: CHAT, approved: true, always: true, everywhere: true, confirm_id: 'c1' }]),
                );
                await act(async () => hold.open());
            });

            it.each(['new files in /Users/Shared/notes', 'reading files in /Users/Shared/notes'])("stays off for an answer that covers one chat only: %s", async (always_scope) => {
                useAlwaysEverywhere.setState({ on: true });
                const client = permissionClient({ ...REQUEST, always_scope });
                await mount(client);
                await sendText('Save it');
                await screen.findByTestId('perm-always');
                expect(screen.queryByTestId('perm-everywhere')).toBeNull();
                await still();
                await fireEvent.press(screen.getByTestId('perm-always'));
                await waitFor(() => expect(client.confirmations).toEqual([{ session_id: CHAT, approved: true, always: true, confirm_id: 'c1' }]));
                await act(async () => hold.open());
            });

            it('is offered for changes to files beside an answer that covers one chat only, and sent with that answer alone', async () => {
                const client = permissionClient({ ...REQUEST, always_scope: 'new files in /Users/Shared/notes', changes_scope: 'changes to files in /Users/Shared/notes' } as StreamEvent);
                await mount(client);
                await sendText('Save it');
                await screen.findByTestId('perm-always');
                expect(screen.queryByTestId('perm-everywhere')).toBeNull();
                await fireEvent.press(screen.getByText(t('prompt.files.more')));
                await screen.findByTestId('perm-everywhere');
                await still();
                await fireEvent.press(screen.getByTestId('perm-everywhere'));
                expect(screen.getByTestId('perm-always-changes')).toHaveTextContent(/in every chat/);
                expect(screen.getByTestId('perm-always')).not.toHaveTextContent(/in every chat/);
                await still();
                await fireEvent.press(screen.getByTestId('perm-always-changes'));
                await waitFor(() =>
                    expect(client.confirmations).toEqual([{ session_id: CHAT, approved: true, always: true, everywhere: true, changes: true, confirm_id: 'c1' }]),
                );
                await act(async () => hold.open());
            });

            it('never carries every chat on Allow once or Deny', async () => {
                useAlwaysEverywhere.setState({ on: true });
                const client = permissionClient(REQUEST);
                await mount(client);
                await sendText('Save it');
                await screen.findByTestId('perm-deny');
                await still();
                await fireEvent.press(screen.getByTestId('perm-deny'));
                await waitFor(() => expect(client.confirmations).toEqual([{ session_id: CHAT, approved: false, always: false, confirm_id: 'c1' }]));
                await act(async () => hold.open());
            });

            it("shows the PC-only notice where the PC refuses this device a grant for every chat, and the prompt stays", async () => {
                useAlwaysEverywhere.setState({ on: true });
                const client = createFakeClient({
                    sessions: [SESSION],
                    messages: { [CHAT]: [message(1, 'user', 'Save it')] },
                    savedGrantsPcOnly: true,
                    replies: async function* (): AsyncGenerator<StreamEvent> {
                        yield REQUEST;
                        await hold.opened;
                        yield { type: 'done', message_id: 2, content: '' };
                    },
                });
                await mount(client);
                await sendText('Save it');
                await screen.findByTestId('perm-always');
                await still();
                await fireEvent.press(screen.getByTestId('perm-always'));
                expect(await screen.findByTestId('perm-pc-only')).toHaveTextContent(t('mobileApp.settings.pcOnly'));
                expect(screen.getByTestId('perm-card')).toBeTruthy();
                expect(client.confirmations).toEqual([]);
                await act(async () => hold.open());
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
                    jest.advanceTimersByTime(FULL_SCREEN_SETTLE_MS + 100);
                });
            const COMPOSER = 200;
            /** The room between the header and the composer, which the card and the transcript share. */
            const roomIs = async (space: number) => {
                await layout('screen-room', space + COMPOSER);
                await layout('chat-footer-above', 0);
                await layout('chat-footer-below', COMPOSER);
            };
            async function showCard() {
                const view = await mount(permissionClient(CODE));
                await sendText('Tidy my project files.');
                await screen.findByTestId('perm-card');
                for (const id of ['perm-code-risk', 'perm-hidden-note']) expect(screen.getByTestId(id)).toBeTruthy();
                await roomIs(mockKeyboardUp ? 260 : SPACE);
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

            describe('above the keyboard', () => {
                const COMMAND = { type: 'permission_request', tool: 'run_shell_command', confirm_id: 'c4', args: { command: Array.from({ length: 16 }, (_, i) => `echo ${i}`).join('\n') }, timeout_seconds: 600 } as StreamEvent;
                const WRITE = { type: 'permission_request', tool: 'write_file', confirm_id: 'c5', args: { file_path: '/Users/Shared/a.md', content: 'one\ntwo' }, timeout_seconds: 600 } as StreamEvent;
                it.each(
                    [COMMAND, WRITE].flatMap((asked) =>
                        [700, 420, 340, 300].flatMap((space) => [['transcript', 'card'], ['card', 'transcript']].map((order) => [asked.tool, space, order.join(' then '), asked, order] as const)),
                    ),
                )('settles on one layout: %s, %i points of room, laid out %s', async (_tool, space, _order, asked, order) => {
                    mockKeyboardUp = true;
                    await mount(permissionClient(asked));
                    await sendText('Go on');
                    await screen.findByTestId('perm-card');
                    await roomIs(space);
                    const answers = 160;
                    const text = 336;
                    const hidden = () => screen.queryByTestId('perm-hide-keyboard') !== null;
                    // As tall as what it shows: its heading and padding, then a button, or the preview with the answers under it.
                    const cardHeight = () => (hidden() ? 130 : Math.min(space, 24 + 70 + 98 + 60 + answers));
                    const switches: string[] = [];
                    // Every redraw is laid out, and each layout reports its two heights one after the other, behind those still waiting.
                    const reports: [string, number][] = [];
                    const lay = () => {
                        const card = cardHeight();
                        const heights: Record<string, [string, number]> = { card: ['chat-approval', card], transcript: ['chat-transcript-area', Math.max(0, space - card)] };
                        reports.push(...order.map((part) => heights[part]!));
                    };
                    const parts = async () => {
                        await layout('perm-head', 24);
                        await layout('perm-answers', answers);
                        await fireEvent(screen.getByTestId('perm-preview-scroll'), 'contentSizeChange', 342, text);
                    };
                    lay();
                    await parts();
                    let was = false;
                    for (let n = 0; n < 60; n++) {
                        if (hidden() !== was) {
                            was = hidden();
                            switches.push(was ? 'hidden' : 'shown');
                            lay();
                            if (!was) await parts();
                        }
                        const report = reports.shift();
                        if (!report) break;
                        await layout(...report);
                    }
                    if (hidden() !== was) switches.push(hidden() ? 'hidden' : 'shown');
                    if (switches.length > 1) console.warn(`${switches.length} switches, ${reports.length} reports still waiting`);
                    expect(switches.length).toBeLessThanOrEqual(1);
                    expect(screen.queryByTestId('perm-allow') === null || screen.queryByTestId('perm-preview-box') !== null).toBe(true);
                    if (space === 700) expect(hidden()).toBe(false);
                    await act(async () => hold.open());
                });
            });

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

            it('hides its answers at most once while the keyboard slides in, and shows them once as it slides out', async () => {
                mockKeyboardUp = true;
                await showCard();
                await layout('perm-head', 24);
                await layout('perm-answers', 160);
                await fireEvent(screen.getByTestId('perm-preview-scroll'), 'contentSizeChange', 342, 336);
                const hidden = () => screen.queryByTestId('perm-hide-keyboard') !== null;
                const slide = async (rooms: number[]) => {
                    const seen = [hidden()];
                    for (const room of rooms) {
                        await layout('screen-room', room + COMPOSER);
                        const card = hidden() ? 130 : Math.min(room, 412);
                        await layout('chat-transcript-area', Math.max(0, room - card));
                        await layout('chat-approval', card);
                        if (hidden() !== seen.at(-1)) seen.push(hidden());
                    }
                    return seen;
                };
                const down = Array.from({ length: 12 }, (_, i) => 700 - i * 36);
                await slide([700]);
                expect(await slide(down)).toEqual([false, true]);
                expect(await slide([...down].reverse())).toEqual([true, false]);
                await act(async () => hold.open());
            });

            it('takes less room when what is above or below it grows, and only once', async () => {
                mockKeyboardUp = true;
                await showCard();
                await layout('perm-head', 24);
                await layout('perm-answers', 160);
                await fireEvent(screen.getByTestId('perm-preview-scroll'), 'contentSizeChange', 342, 336);
                await roomIs(420);
                expect(screen.queryByTestId('perm-hide-keyboard')).toBeNull();
                // A queued message, a notice or more lines in the box.
                await layout('chat-footer-below', COMPOSER + 100);
                expect(screen.getByTestId('perm-hide-keyboard')).toBeTruthy();
                await layout('chat-footer-below', COMPOSER);
                expect(screen.queryByTestId('perm-hide-keyboard')).toBeNull();
                await layout('chat-footer-above', 100);
                expect(screen.getByTestId('perm-hide-keyboard')).toBeTruthy();
                await act(async () => hold.open());
            });

            it.each([
                ['opens the page when the card needs more', 400, true],
                ['stays inline when it fits', 600, false],
            ])('%s, whatever order its layouts arrive in', async (_, space, opens) => {
                for (const order of [['chat-transcript-area', 'chat-approval'], ['chat-approval', 'chat-transcript-area']]) {
                    hold = gate();
                    const view = await showCard();
                    await roomIs(space);
                    await layout('perm-head', 24);
                    await layout('perm-answers', 318);
                    // The card grows as its parts are measured, with older reports still arriving.
                    for (const card of [130, 450, 130, 450]) {
                        for (const id of order) await layout(id, id === 'chat-approval' ? card : Math.max(1, space - card));
                    }
                    expect(screen.queryByTestId('perm-modal')).toBeNull();
                    await settle();
                    expect(screen.queryByTestId('perm-modal') !== null).toBe(opens);
                    await endTurn();
                    await view.unmount();
                    useChatStreamStore.setState({ turns: {}, resolved: {} });
                }
            });

            it('stays inline when it arrives over the keyboard and the screen relayouts late once the keyboard is down', async () => {
                await keyboardGoesDown(24, 260);
                // The card's parts lay out at full size before the screen has caught up with the keyboard going.
                await layout('perm-answers', 318);
                await settle();
                await settle();
                expect(screen.queryByTestId('perm-modal')).toBeNull();
                await roomIs(SPACE);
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
                await roomIs(SPACE);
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

    describe('back from the background', () => {
        let appState: ((state: string) => void)[] = [];
        beforeEach(() => {
            appState = [];
            jest.spyOn(AppState, 'addEventListener').mockImplementation(((type: string, handler: (state: string) => void) => {
                if (type === 'change') appState.push(handler);
                return { remove: () => (appState = appState.filter((h) => h !== handler)) };
            }) as unknown as typeof AppState.addEventListener);
        });
        afterEach(() => jest.restoreAllMocks());

        async function backgroundThenForeground() {
            await act(async () => [...appState].forEach((h) => h('background')));
            await act(async () => [...appState].forEach((h) => h('active')));
        }

        const READING: StreamEvent = { type: 'status', status: 'working', message: 'Reading your request' };

        it('keeps a quiet running turn running, with its status and Stop, until GAIA ends it', async () => {
            const replay = gate();
            const lostView = gate();
            const messages = { [CHAT]: [message(1, 'user', 'Write a guide')] };
            const base = createFakeClient({
                sessions: [SESSION],
                messages,
                replies: async function* (): AsyncGenerator<StreamEvent> {
                    yield READING;
                    await lostView.opened;
                },
            });
            const client = {
                ...base,
                // The re-attach answers late, as over a phone's freshly woken connection.
                attachToRun: async function* (): AsyncGenerator<StreamEvent> {
                    await replay.opened;
                    yield READING;
                    yield { type: 'done', message_id: 2, content: 'Step 1. Dig.' };
                },
            } as typeof base;
            await mount(client);

            await sendText('Write a guide');
            expect(await screen.findByText(t('live.readingRequest'))).toBeTruthy();
            await backgroundThenForeground();

            expect(screen.getByText(t('live.readingRequest'))).toBeTruthy();
            expect(screen.getByTestId('composer-stop')).toBeTruthy();
            expect(screen.queryByTestId('composer-send')).toBeNull();

            messages[CHAT].push(message(2, 'assistant', 'Step 1. Dig.'));
            await act(async () => replay.open());
            expect(await screen.findByText('Step 1. Dig.')).toBeTruthy();
            await waitFor(() => expect(screen.queryByTestId('composer-stop')).toBeNull());
            expect(screen.queryByText(t('live.readingRequest'))).toBeNull();
            expect(client.sent.map((s) => s.message)).toEqual(['Write a guide']);
            await act(async () => lostView.open());
        });

        it('shows a turn that ended while away as finished', async () => {
            const lostView = gate();
            const messages = { [CHAT]: [message(1, 'user', 'Write a guide')] };
            // No turn is running when the phone re-attaches, so the attach replays nothing.
            const client = createFakeClient({
                sessions: [SESSION],
                messages,
                replies: async function* (): AsyncGenerator<StreamEvent> {
                    yield READING;
                    await lostView.opened;
                },
            });
            await mount(client);

            await sendText('Write a guide');
            expect(await screen.findByText(t('live.readingRequest'))).toBeTruthy();
            messages[CHAT].push(message(2, 'assistant', 'All ten steps.'));
            await backgroundThenForeground();

            expect(await screen.findByText('All ten steps.')).toBeTruthy();
            await waitFor(() => expect(screen.queryByTestId('composer-stop')).toBeNull());
            expect(screen.queryByText(t('live.readingRequest'))).toBeNull();
            await act(async () => lostView.open());
        });
    });
});
