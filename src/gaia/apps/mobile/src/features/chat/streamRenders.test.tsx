// Copyright(C) 2026 Advanced Micro Devices, Inc. All rights reserved.
// SPDX-License-Identifier: MIT

import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { act, render, screen, waitFor } from '@testing-library/react-native';
import { ReadableStream as NodeReadableStream } from 'node:stream/web';
import type { ReactNode } from 'react';
import { Dimensions, FlatList } from 'react-native';
import { SafeAreaProvider } from 'react-native-safe-area-context';

import type { Message, StreamEvent } from '@/api/client.types';
import { createFakeClient } from '@/api/fake';
import { createHttpClient } from '@/api/http';
import { GaiaClientProvider } from '@/data';
import { detachTurn, sendTurn, stopTurn } from '@/data/chatStream';
import type { FetchResponseLike } from '@/platform/fetch.types';
import { IDLE_TURN, readTurn, updateTurn, useChatStreamStore, writeTurn } from '@/state/chatStreams';
import { useLocaleStore } from '@/state/locale';
import { bytes, createRecordingFetch, jsonResponse } from '@/test-support/fakeFetch';
import { ThemeProvider } from '@/ui';
import { SheetHost } from '@/ui/overlays/SheetHost';
import { useAppearance } from '@/ui/theme/appearanceStore';

import { ChatScreen } from './ChatScreen';
import { Markdown } from './markdown/Markdown';
import { jumpToMessage } from './messages/jumpToMessage';
import { MessageListView } from './messages/MessageList';
import { ResourceStrip } from './header/ResourceStrip';
import { PanelBody } from './session-panel/SessionPanel';

// One call of each spied hook is one render of the component that owns it.
const mockCalls = { bubble: 0, strip: 0, panel: 0, block: 0, parse: 0, parsed: 0, steps: 0 };
jest.mock('./activity/stepsFromEvents', () => {
    const actual = jest.requireActual('./activity/stepsFromEvents');
    return { ...actual, stepsFromEvents: (...args: unknown[]) => (mockCalls.steps++, actual.stepsFromEvents(...args)) };
});
jest.mock('remark-parse', () => {
    const actual = jest.requireActual('remark-parse').default;
    return {
        __esModule: true,
        default: function counted(this: { parser: (doc: string, file: unknown) => unknown }, ...args: unknown[]) {
            actual.apply(this, args);
            const parse = this.parser;
            this.parser = (doc, file) => {
                mockCalls.parse += 1;
                mockCalls.parsed += String(doc).length;
                return parse(doc, file);
            };
        },
    };
});
// Called once for each paragraph, heading or table cell drawn.
jest.mock('./markdown/inline', () => {
    const actual = jest.requireActual('./markdown/inline');
    return { ...actual, renderInline: (...args: unknown[]) => (mockCalls.block++, actual.renderInline(...args)) };
});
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

/** Events of one read handled before a touch gets its turn. */
const SLICE_EVENTS = 100;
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

/** What a model sends in 400 pieces: a table of 80 rows, then one long paragraph. */
const LONG_REPLY = [
    '\n\n| Buoy | Depth | Note |\n|---|---|---|\n',
    ...Array.from({ length: 80 }, (_, n) => `| ${n} | ${3 + (n % 9)} m | **checked** by \`hand\` |\n`),
    '\n\n',
    ...Array.from({ length: 320 }, (_, n) => `Line ${n} has a *slanted* word, \`code\` and **bold**. `),
].join('');
const PIECE = 'One ~ more *slanted* line. ';
const REQUEST: StreamEvent = { type: 'permission_request', tool: 'write_file', confirm_id: 'c1', timeout_seconds: 60 };
const QUEUED = [25, 100, 400, 1200];

/** What the queued pieces are; `mixed` goes from reasoning to text and back, as a turn of several steps does. */
type Kind = 'text' | 'reasoning' | 'mixed';
const KINDS: Kind[] = ['text', 'reasoning', 'mixed'];
const MIXED_RUNS = 4;
/** Each change between reasoning and text writes what waits, so the order stays. */
const changesOf = (kind: Kind) => (kind === 'mixed' ? MIXED_RUNS - 1 : 0);

function piecesOf(kind: Kind, count: number): StreamEvent[] {
    return Array.from({ length: count }, (_, n) => {
        const reasoning = kind === 'reasoning' || (kind === 'mixed' && Math.floor((n * MIXED_RUNS) / count) % 2 === 0);
        return { type: reasoning ? 'thinking' : 'chunk', content: (n ? '' : '\n\n') + PIECE };
    });
}

/** A task of its own, as a touch or a drawing is: it waits for the running task and all its microtasks. */
const task = () => new Promise<void>((resolve) => setImmediate(resolve));

async function pass(ms: number) {
    for (let at = 0; at < ms; at += 10) {
        jest.advanceTimersByTime(10);
        await task();
        await task();
    }
}

/** A chat whose turn already holds `inTurn` long replies, under `earlier` turns that hold one each. Time stands still unless `pass` moves it. */
async function longChat(inTurn: number, earlier: number) {
    let stream!: { enqueue(chunk: Uint8Array): void };
    const body = new NodeReadableStream<Uint8Array>({ start: (controller) => void (stream = controller) });
    const { fetch, calls } = createRecordingFetch((call) =>
        call.url.endsWith('/api/chat/send')
            ? ({ ok: true, status: 200, headers: { get: () => 'text/event-stream' }, body, text: async () => '' } as unknown as FetchResponseLike)
            : jsonResponse({ status: 'ok' }),
    );
    const http = createHttpClient({ baseUrl: 'http://127.0.0.1:4210', fetch });
    const saved = Array.from({ length: earlier * 2 }, (_, i) => (i % 2 ? { ...message(i + 1), content: LONG_REPLY } : message(i + 1)));
    const client = { ...createFakeClient({ sessions: [SESSION], messages: { [CHAT]: saved } }), sendMessage: http.sendMessage, cancelChat: http.cancelChat };
    const { Wrap, queryClient } = wrapper(client);
    const deps = { client, queryClient };
    const view = await render(<ChatScreen sessionId={CHAT} />, { wrapper: Wrap });
    if (earlier) await screen.findByText(`Message number ${earlier * 2 - 1}`);
    await act(async () => void sendTurn(deps, CHAT, 'Go'));
    const env = globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean };
    // As in the app, React draws by itself.
    env.IS_REACT_ACT_ENVIRONMENT = false;
    jest.useFakeTimers({ doNotFake: ['nextTick', 'queueMicrotask', 'setImmediate', 'clearImmediate', 'performance', 'hrtime'] });
    const send = (events: StreamEvent[]) => stream.enqueue(bytes(events.map((e) => `data: ${JSON.stringify(e)}\n\n`).join('')));
    await task();
    send([{ type: 'chunk', content: `Start.${LONG_REPLY.repeat(inTurn)}` }]);
    await pass(3000);
    mockCalls.block = mockCalls.parse = mockCalls.parsed = mockCalls.steps = 0;
    let writes = 0;
    const unsubscribe = useChatStreamStore.subscribe(() => void (writes += 1));
    return {
        /** All of it arrives in one read, as it does when the phone fell behind. */
        flood: (kind: Kind, count: number, ...then: StreamEvent[]) => send([...piecesOf(kind, count), ...then]),
        stop: () => stopTurn(deps, CHAT),
        seen: () => ({
            writes,
            pieces: [readTurn(CHAT).liveText, ...readTurn(CHAT).events.map((e) => e.content ?? '')].join('').split('~').length - 1,
            // Blocks of the reply, and the turn's list of steps, which holds its reasoning.
            redrawn: mockCalls.block + mockCalls.steps,
            blocks: mockCalls.block,
            parses: mockCalls.parse,
            cancels: calls.filter((c) => c.url.endsWith('/api/chat/cancel')).length,
        }),
        async close() {
            unsubscribe();
            detachTurn(CHAT);
            await pass(100);
            jest.useRealTimers();
            env.IS_REACT_ACT_ENVIRONMENT = true;
            await view.unmount();
            queryClient.clear();
        },
    };
}

describe('a long, fast reply', () => {
    describe.each(['in the same turn', 'in earlier turns'])('under long replies %s', (where) => {
        it.each(KINDS)('redraws as little for %s as in an empty chat', async (kind) => {
            const redrawn: number[] = [];
            for (const replies of [0, 1, 2]) {
                const chat = await longChat(where === 'in the same turn' ? replies : 0, where === 'in the same turn' ? 0 : replies);
                chat.flood(kind, 100);
                await pass(1000);
                const seen = chat.seen();
                expect(seen.pieces).toBe(100);
                // One paragraph changes, so each drawing of the reply redraws one block.
                expect(seen.parses).toBeLessThanOrEqual(seen.blocks);
                redrawn.push(seen.redrawn);
                await chat.close();
            }
            expect(redrawn[0]).toBeGreaterThan(0);
            expect(redrawn[0]).toBeLessThanOrEqual(5 + 2 * changesOf(kind));
            expect(redrawn).toEqual([redrawn[0], redrawn[0], redrawn[0]]);
        }, 120_000);
    });

    it('parses no more of the turn under two long replies than under one', async () => {
        const parsed: number[] = [];
        for (const replies of [1, 2]) {
            const chat = await longChat(replies, 0);
            chat.flood('text', 100);
            await pass(1000);
            expect(chat.seen().pieces).toBe(100);
            parsed.push(mockCalls.parsed);
            await chat.close();
        }
        expect(parsed[0]).toBeGreaterThan(0);
        expect(parsed[1]).toBe(parsed[0]);
    }, 60_000);

    it.each(KINDS)('handles a tap on Stop after a few store writes, however much %s is queued', async (kind) => {
        for (const queued of QUEUED) {
            const chat = await longChat(1, 0);
            chat.flood(kind, queued);
            await task();
            const before = chat.seen();
            chat.stop();
            expect(before).toMatchObject({ cancels: 0 });
            expect(before.writes).toBeLessThanOrEqual(2 + changesOf(kind));
            expect(before.redrawn).toBeLessThanOrEqual(5 + changesOf(kind));
            expect(before.parses).toBeLessThanOrEqual(1);
            const tapped = chat.seen();
            expect(tapped.cancels).toBe(1);
            expect(tapped.pieces).toBe(Math.min(queued, SLICE_EVENTS));
            await pass(1000);
            expect(chat.seen().pieces).toBe(queued);
            expect(chat.seen().redrawn).toBeLessThanOrEqual(10 + 2 * changesOf(kind));
            await chat.close();
        }
    }, 120_000);

    it.each(KINDS)('shows a request after a few redraws, however much %s is queued before it', async (kind) => {
        for (const queued of QUEUED) {
            const chat = await longChat(1, 0);
            chat.flood(kind, queued, REQUEST);
            for (let i = 0; i < 100 && !readTurn(CHAT).pendingPermission; i++) await pass(10);
            expect(readTurn(CHAT).pendingPermission?.confirm_id).toBe('c1');
            expect(chat.seen().pieces).toBe(queued);
            expect(chat.seen().writes).toBeLessThanOrEqual(10 + changesOf(kind));
            expect(chat.seen().redrawn).toBeLessThanOrEqual(10 + 2 * changesOf(kind));
            expect(chat.seen().parses).toBeLessThanOrEqual(chat.seen().blocks);
            await chat.close();
        }
    }, 120_000);

    it('keeps the text moving while pieces arrive faster than it can be drawn', async () => {
        const chat = await longChat(0, 0);
        for (let i = 0; i < 40; i++) {
            chat.flood('text', 1);
            await pass(10);
        }
        expect(chat.seen().blocks).toBeGreaterThan(2);
        await chat.close();
    }, 60_000);
});

describe('the finished blocks of a streaming reply', () => {
    const window = Dimensions.get('window');
    const look = useAppearance.getState().scheme;
    afterEach(() =>
        act(async () => {
            useAppearance.getState().setScheme(look);
            useLocaleStore.getState().setLocale(null);
            Dimensions.set({ window });
        }),
    );

    const reply = (last: string, documents = [{ id: 'd1', filename: 'report.pdf' }]) => <Markdown text={`From report.pdf.\n\nA second one.\n\n${last}`} streaming documents={documents} />;

    async function drawn() {
        const { Wrap, queryClient } = wrapper(createFakeClient({ sessions: [SESSION] }));
        const view = await render(reply('And'), { wrapper: Wrap });
        mockCalls.block = 0;
        return { view, close: () => queryClient.clear() };
    }

    it('stay as they are while the last one grows', async () => {
        const { view, close } = await drawn();
        const documents = [{ id: 'd1', filename: 'report.pdf' }];
        await view.rerender(reply('And', documents));
        mockCalls.block = 0;
        await view.rerender(reply('And more', documents));
        await screen.findByText(/And more/);
        expect(mockCalls.block).toBe(1);
        close();
    });

    it('stay as they are when the parser starts at a later block', async () => {
        const { Wrap, queryClient } = wrapper(createFakeClient({ sessions: [SESSION] }));
        const list = (last: string) => <Markdown text={`One.\n\n- a\n- b\n\n${last}`} streaming />;
        const view = await render(list('And'), { wrapper: Wrap });
        mockCalls.block = 0;
        await view.rerender(list('And more'));
        await screen.findByText(/And more/);
        expect(mockCalls.block).toBe(1);
        queryClient.clear();
    });

    it.each<[string, (view: Awaited<ReturnType<typeof render>>) => unknown]>([
        ['theme', () => useAppearance.getState().setScheme('dark')],
        ['language', () => useLocaleStore.getState().setLocale('de')],
        ['text size', () => Dimensions.set({ window: { ...window, fontScale: 2 } })],
        ['documents', (view) => view.rerender(reply('And', [{ id: 'd2', filename: 'other.pdf' }]))],
    ])('are all drawn again when the %s changes', async (_what, change) => {
        const { view, close } = await drawn();
        await act(async () => void (await change(view)));
        await waitFor(() => expect(mockCalls.block).toBeGreaterThanOrEqual(3));
        close();
    });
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
