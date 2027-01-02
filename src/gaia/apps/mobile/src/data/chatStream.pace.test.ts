// Copyright(C) 2026 Advanced Micro Devices, Inc. All rights reserved.
// SPDX-License-Identifier: MIT

import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { act, renderHook } from '@testing-library/react-native';
import { ReadableStream as NodeReadableStream } from 'node:stream/web';
import { createElement, type ReactNode } from 'react';
import { AppState, type AppStateStatus } from 'react-native';

import type { StreamEvent } from '@/api/client.types';
import { createHttpClient } from '@/api/http';
import { GaiaClientProvider } from '@/data';
import type { FetchResponseLike } from '@/platform/fetch.types';
import { readTurn, useChatStreamStore, type ChatTurn } from '@/state/chatStreams';
import { bytes, createRecordingFetch, jsonResponse } from '@/test-support/fakeFetch';

import { attachTurn, detachTurn, sendTurn, stopTurn, TEXT_WRITE_MS, useChatActions } from './chatStream';

const text = (content: string): StreamEvent => ({ type: 'chunk', content });
const thought = (content: string): StreamEvent => ({ type: 'thinking', content });
const REQUEST: StreamEvent = { type: 'permission_request', tool: 'write_file', confirm_id: 'c1', timeout_seconds: 60 };
const QUESTION: StreamEvent = { type: 'needs_input', request_id: 'q1', question: 'Which one?', options: [] };

const open: string[] = [];

/** A chat whose connections the test feeds; `states` is every state of its turn the store held. */
function chat(id: string, tap?: (event: StreamEvent) => void) {
    open.push(id);
    const streams: ReadableStreamDefaultController<Uint8Array>[] = [];
    const { fetch, calls } = createRecordingFetch((call) => {
        if (!/\/api\/chat\/(send|attach)/.test(call.url)) return jsonResponse(call.url.includes('/messages') ? { messages: [], total: 0 } : { status: 'ok' });
        const body = new NodeReadableStream<Uint8Array>({ start: (controller) => void streams.push(controller as ReadableStreamDefaultController<Uint8Array>) });
        return { ok: true, status: 200, headers: { get: () => 'text/event-stream' }, body, text: async () => '' } as unknown as FetchResponseLike;
    });
    const deps = {
        client: createHttpClient({ baseUrl: 'http://127.0.0.1:4210', fetch }),
        queryClient: new QueryClient({ defaultOptions: { queries: { retry: false, gcTime: Infinity } } }),
    };
    const states: ChatTurn[] = [];
    useChatStreamStore.subscribe((s) => {
        const turn = s.turns[id];
        if (turn && turn !== states.at(-1)) states.push(turn);
    });
    return {
        deps,
        states,
        streams,
        calls,
        turn: () => readTurn(id),
        send: () => sendTurn(deps, id, 'Go', { tap }),
        /** The events arrive in one read, and no time passes. */
        async arrive(...events: StreamEvent[]) {
            streams.at(-1)!.enqueue(bytes(events.map((e) => `data: ${JSON.stringify(e)}\n\n`).join('')));
            await jest.advanceTimersByTimeAsync(0);
        },
    };
}

/** A turn with "One" in the store and " two three" still waiting. */
async function waiting(id: string, tap?: (event: StreamEvent) => void) {
    const c = chat(id, tap);
    c.send();
    await jest.advanceTimersByTimeAsync(0);
    await c.arrive(text('One'), text(' two'), text(' three'));
    expect(c.turn().liveText).toBe('One');
    return c;
}

beforeEach(() => jest.useFakeTimers({ doNotFake: ['nextTick', 'queueMicrotask'] }));
afterEach(() => {
    for (const id of open.splice(0)) detachTurn(id);
    jest.restoreAllMocks();
    jest.useRealTimers();
});

describe('reply text on its way to the store', () => {
    it('is written once for all the pieces that arrive within the time', async () => {
        const c = await waiting('once');
        const before = c.states.length;
        await c.arrive(text(' four'));
        await jest.advanceTimersByTimeAsync(TEXT_WRITE_MS);
        expect(c.turn().liveText).toBe('One two three four');
        expect(c.states.length).toBe(before + 1);
    });

    it('is written at once after a pause', async () => {
        const c = await waiting('pause');
        await jest.advanceTimersByTimeAsync(TEXT_WRITE_MS * 3);
        await c.arrive(text(' later'));
        expect(c.turn().liveText).toBe('One two three later');
    });

    it.each([
        ['a request', REQUEST, (t: ChatTurn) => t.pendingPermission],
        ['a question', QUESTION, (t: ChatTurn) => t.pendingQuestion],
        ['a step', { type: 'tool_start', tool: 'read_file' } as StreamEvent, (t: ChatTurn) => t.events.some((e) => e.type === 'tool_start')],
    ])('is in the store before %s right behind it, which waits for nothing', async (name, event, applied) => {
        const c = await waiting(`order ${name}`);
        await c.arrive(text(' four'), event);
        expect(applied(c.turn())).toBeTruthy();
        expect(c.states.find((t) => applied(t))!.liveText).toBe('One two three four');
        expect(c.states.findLast((t) => !applied(t))!.liveText).toBe('One two three four');
    });

    it('closes a request at once when the turn goes on', async () => {
        const c = await waiting('closes');
        await c.arrive(REQUEST);
        expect(c.turn().pendingPermission).not.toBeNull();
        await c.arrive(text(' four'));
        expect(c.turn()).toMatchObject({ pendingPermission: null, liveText: 'One two three four' });
    });

    it('is joined with its own kind only: reasoning, then the reply, in the order they came', async () => {
        const c = await waiting('kinds');
        const before = c.states.length;
        await c.arrive(thought('Let'), thought(' me'), thought(' see'), text(' four'), text(' five'));
        await jest.advanceTimersByTimeAsync(TEXT_WRITE_MS);
        // The waiting text, the reasoning, the text after it.
        expect(c.states.slice(before).map((t) => [t.liveText, t.events.map((e) => e.content)])).toEqual([
            ['One two three', []],
            ['One two three', ['Let me see']],
            ['One two three four five', ['Let me see']],
        ]);
    });

    it('is in the store before a request when it is reasoning', async () => {
        const c = await waiting('thought-request');
        await c.arrive(thought('Let'), thought(' me'), thought(' see'), REQUEST);
        expect(c.turn().pendingPermission).not.toBeNull();
        expect(c.states.findLast((t) => !t.pendingPermission)!.events.map((e) => e.content)).toEqual(['Let me see']);
    });

    it('leaves a request open when it is reasoning, and closes it with the first word of the reply', async () => {
        const c = await waiting('thought-open');
        await c.arrive(REQUEST, thought('Let'), thought(' me'));
        await jest.advanceTimersByTimeAsync(TEXT_WRITE_MS);
        expect(c.turn().pendingPermission).not.toBeNull();
        await c.arrive(thought(' see'), text(' four'));
        expect(c.turn()).toMatchObject({ pendingPermission: null, liveText: 'One two three four' });
        expect(c.turn().events.at(-1)?.content).toBe('Let me see');
    });

    it('never joins reasoning that takes the answer back: that is applied at once', async () => {
        const c = await waiting('retracts');
        await c.arrive(thought('Hm'), { ...thought('Not yet'), retracts_answer: true });
        expect(c.states.findLast((t) => t.liveText)!.liveText).toBe('One two three');
        expect(c.turn().liveText).toBe('');
    });

    it('is seen by the tap as it arrives, each piece once', async () => {
        const seen: string[] = [];
        await waiting('tap', (e) => void seen.push(e.content ?? ''));
        expect(seen).toEqual(['One', ' two', ' three']);
    });

    it('stays with its own chat when two stream at once', async () => {
        const a = await waiting('two-a');
        const b = await waiting('two-b');
        await a.arrive(text(' of A'));
        await b.arrive(text(' of B'), REQUEST);
        expect(a.turn().liveText).toBe('One');
        await jest.advanceTimersByTimeAsync(TEXT_WRITE_MS);
        expect(a.turn()).toMatchObject({ liveText: 'One two three of A', pendingPermission: null });
        expect(b.turn().liveText).toBe('One two three of B');
    });
});

describe('text still waiting when its stream ends', () => {
    /** The last words the store held for the turn. */
    const last = (states: ChatTurn[]) => states.findLast((t) => t.liveText)!.liveText;

    it('is kept by a finished turn', async () => {
        const c = await waiting('done');
        await c.arrive({ type: 'done' });
        expect(last(c.states)).toBe('One two three');
    });

    it('is kept by a failed turn', async () => {
        const c = await waiting('error');
        await c.arrive({ type: 'error', content: 'It broke' });
        expect(last(c.states)).toBe('One two three');
    });

    it('is kept when the connection closes with no end', async () => {
        const c = await waiting('closed');
        c.streams[0].close();
        await jest.advanceTimersByTimeAsync(0);
        expect(last(c.states)).toBe('One two three');
    });

    it('is kept by a dropped connection, and the replay neither repeats nor loses any', async () => {
        const c = await waiting('dropped');
        c.streams[0].error(new Error('gone'));
        await jest.advanceTimersByTimeAsync(0);
        expect(c.turn()).toMatchObject({ liveText: 'One two three', reconnecting: 1 });
        await jest.advanceTimersByTimeAsync(5000);
        expect(c.streams).toHaveLength(2);
        await c.arrive(text('One'), text(' two'), text(' three'), text(' four'), REQUEST);
        expect(c.turn().liveText).toBe('One two three four');
        expect(c.turn().pendingPermission).not.toBeNull();
    });

    it('is written by a tap on Stop, and what the PC still sends is kept until it ends the turn', async () => {
        const c = await waiting('stop');
        stopTurn(c.deps, 'stop');
        expect(c.turn()).toMatchObject({ status: 'stopping', liveText: 'One two three' });
        expect(c.calls.filter((call) => call.url.endsWith('/api/chat/cancel'))).toHaveLength(1);
        await c.arrive(text(' four'), { type: 'done', cancelled: true });
        expect(c.turn().liveText).toBe('One two three four');
        c.streams[0].close();
        await jest.advanceTimersByTimeAsync(10_000);
        expect(c.turn()).toMatchObject({ status: 'idle', stopState: 'stopped' });
    });

    it('is kept by a stop the PC never confirms', async () => {
        const c = await waiting('unconfirmed');
        stopTurn(c.deps, 'unconfirmed');
        await c.arrive(text(' four'));
        await jest.advanceTimersByTimeAsync(60_000);
        expect(c.turn()).toMatchObject({ status: 'idle', stopState: 'unconfirmed', liveText: 'One two three four' });
    });

    it('goes with the turn when the chat is left, and never turns up later', async () => {
        const c = await waiting('left');
        detachTurn('left');
        await jest.advanceTimersByTimeAsync(TEXT_WRITE_MS * 4);
        expect(useChatStreamStore.getState().turns.left).toBeUndefined();
        attachTurn(c.deps, 'left');
        await jest.advanceTimersByTimeAsync(0);
        await c.arrive(text('One'), text(' two'));
        await jest.advanceTimersByTimeAsync(TEXT_WRITE_MS);
        expect(c.turn().liveText).toBe('One two');
    });
});

describe('the app going to the background', () => {
    it('writes the waiting text, and the replay on the way back repeats none of it', async () => {
        let change: (state: AppStateStatus) => void = () => undefined;
        jest.spyOn(AppState, 'addEventListener').mockImplementation((_type, listener) => {
            change = listener as typeof change;
            return { remove: () => undefined } as ReturnType<typeof AppState.addEventListener>;
        });
        const c = chat('away');
        const hook = await renderHook(() => useChatActions('away'), {
            wrapper: ({ children }: { children: ReactNode }) =>
                createElement(QueryClientProvider, { client: c.deps.queryClient }, createElement(GaiaClientProvider, { client: c.deps.client } as Parameters<typeof GaiaClientProvider>[0], children)),
        });
        await act(async () => void (await jest.advanceTimersByTimeAsync(0)));
        await act(async () => c.arrive(text('One'), text(' two'), text(' three')));
        expect(c.turn().liveText).toBe('One');
        await act(async () => change('background'));
        expect(c.turn().liveText).toBe('One two three');
        await act(async () => {
            change('active');
            await jest.advanceTimersByTimeAsync(0);
        });
        expect(c.streams).toHaveLength(2);
        await act(async () => c.arrive(text('One'), text(' two'), text(' three'), text(' four'), REQUEST));
        expect(c.turn().liveText).toBe('One two three four');
        await hook.unmount();
        c.deps.queryClient.clear();
    });
});
