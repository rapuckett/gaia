// Copyright(C) 2026 Advanced Micro Devices, Inc. All rights reserved.
// SPDX-License-Identifier: MIT

import { QueryClient, QueryObserver } from '@tanstack/react-query';

import type { Message, MessageList, StreamEvent } from '@/api/client.types';
import { GaiaApiError, GaiaNetworkError, GaiaStreamDroppedError, type GaiaError } from '@/api/errors';
import { createFakeClient } from '@/api/fake';
import { readTurn } from '@/state/chatStreams';
import { noteUndecided, undecidedOf } from '@/state/undecidedSends';

import { dropAllTurns, findSaved, resumeUndecided, retryLastTurn, sendTurn } from './chatStream';
import { queryKeys } from './queries';

const TEXT = 'And the second file?';

function message(id: number, role: Message['role'], content: string): Message {
    return { id, session_id: 'c', role, content, created_at: '2026-12-23T00:00:00Z', rag_sources: null };
}

const MINUTE = 60_000;
/** As the PC writes it: UTC with its offset. */
const minutesAgo = (n: number) => new Date(Date.now() - n * MINUTE).toISOString().replace('Z', '000+00:00');

async function settle(): Promise<void> {
    for (let i = 0; i < 20; i++) await jest.advanceTimersByTimeAsync(1);
}

/** A chat with one exchange (answered unless `exchange` says otherwise) whose next send fails before any event. */
async function chat(failure: GaiaError, { saves = false, exchange = [message(1, 'user', 'First?'), message(2, 'assistant', 'One.')] } = {}) {
    const saved = [...exchange];
    let reachable = true;
    const deleted: number[] = [];
    const sent: string[] = [];
    const client = {
        ...createFakeClient(),
        async getMessages(): Promise<MessageList> {
            if (!reachable) throw new GaiaNetworkError('http://pc', new Error('offline'));
            return { messages: [...saved], total: saved.length };
        },
        async deleteMessagesFrom(_sessionId: string, id: number) {
            deleted.push(id);
            return { deleted: true as const, count: 1 };
        },
        async *sendMessage(_sessionId: string, text: string): AsyncGenerator<StreamEvent> {
            sent.push(text);
            if (saves) saved.push(message(3, 'user', text));
            throw failure;
        },
        async *attachToRun(): AsyncGenerator<StreamEvent> {},
    };
    const queryClient = new QueryClient({ defaultOptions: { queries: { retry: false } } });
    const key = queryKeys.messages('c');
    const unmount = new QueryObserver(queryClient, { queryKey: key, queryFn: () => client.getMessages() }).subscribe(() => {});
    await settle();
    const kept: string[] = [];
    const why: (string | undefined)[] = [];
    const deps = { client, queryClient };
    return {
        deps,
        kept,
        why,
        saveOnPc: (at: string) => void saved.push({ ...message(3, 'user', TEXT), created_at: at }, message(4, 'assistant', 'Two.')),
        sent,
        deleted,
        unmount,
        setReachable: (on: boolean) => {
            reachable = on;
        },
        send: () => sendTurn(deps, 'c', TEXT, { keep: (text, error) => (kept.push(text), why.push(error?.messageKey)) }),
        reread: () => queryClient.refetchQueries({ queryKey: key }),
        /** Every place the text can be seen: the transcript and the kept (Not sent or waiting) line. */
        shown: () => [...(queryClient.getQueryData<MessageList>(key)?.messages ?? []).map((m) => m.content), ...kept].filter((t) => t === TEXT).length,
    };
}

const refusals = [409, 429, 500].map((status) => new GaiaApiError(status, 'No.'));
const lost = new GaiaNetworkError('http://pc', new Error('reset'));

describe('a message GAIA did not save', () => {
    beforeEach(() => jest.useFakeTimers());
    afterEach(() => {
        dropAllTurns();
        jest.useRealTimers();
    });

    it.each([...refusals, lost])('is kept once when the send fails with %s', async (failure) => {
        const c = await chat(failure);
        c.send();
        await settle();
        expect(c.shown()).toBe(1);
        expect(c.kept).toEqual([TEXT]);
        expect(readTurn('c').error).toBeNull();
        expect(c.sent).toEqual([TEXT]);
        c.unmount();
    });

    it.each(refusals.slice(0, 2))('is kept once on %s when the transcript read fails too', async (failure) => {
        const c = await chat(failure);
        c.setReachable(false);
        c.send();
        await settle();
        expect(c.shown()).toBe(1);
        expect(c.kept).toEqual([TEXT]);
        c.setReachable(true);
        await c.reread();
        await settle();
        expect(c.shown()).toBe(1);
        c.unmount();
    });

    it.each([refusals[2]!, lost])('stays on screen after %s until the transcript can say', async (failure) => {
        // An unanswered earlier question, which a careless Try again would delete and send again.
        const c = await chat(failure, { exchange: [message(1, 'user', 'First?')] });
        c.setReachable(false);
        c.send();
        await settle();
        expect(c.shown()).toBe(1);
        expect(c.kept).toEqual([]);
        expect(readTurn('c').error).toBe(failure);
        c.setReachable(true);
        await expect(retryLastTurn(c.deps, 'c', null, () => {})).resolves.toBe(false);
        await settle();
        expect(c.deleted).toEqual([]);
        expect(c.sent).toEqual([TEXT]);
        expect(c.shown()).toBe(1);
        expect(c.kept).toEqual([TEXT]);
        c.unmount();
    });

    it('is kept when the line drops before any event and GAIA never saved it', async () => {
        const c = await chat(new GaiaStreamDroppedError(new Error('reset')));
        // As a queued send does: the drop counts it as taken.
        sendTurn(c.deps, 'c', TEXT, { keep: (text) => c.kept.push(text), onQueuedOutcome: () => {} });
        await settle();
        expect(c.shown()).toBe(1);
        expect(c.kept).toEqual([TEXT]);
        c.unmount();
    });

    it.each([refusals[2]!, lost])('is left to Try again when GAIA saved it before %s', async (failure) => {
        const c = await chat(failure, { saves: true });
        c.send();
        await settle();
        expect(c.shown()).toBe(1);
        expect(c.kept).toEqual([]);
        expect(readTurn('c').error).toBe(failure);
        c.unmount();
    });
});

describe('the same text sent from the PC after this phone last read the chat', () => {
    beforeEach(() => jest.useFakeTimers());
    afterEach(() => {
        dropAllTurns();
        jest.useRealTimers();
    });

    it.each([
        ['ten minutes earlier', () => minutesAgo(10)],
        ['just outside the time a send takes', () => minutesAgo(1.1)],
        ['at a time that cannot be read', () => 'yesterday'],
        ['at no time', () => undefined as unknown as string],
    ])('does not pass for the message the phone could not send when it was saved %s', async (_when, at) => {
        const c = await chat(lost);
        await jest.advanceTimersByTimeAsync(20 * MINUTE);
        c.saveOnPc(at());
        c.send();
        await settle();
        expect(c.kept).toEqual([TEXT]);
        expect(c.why).toEqual(['queue.errorSameText']);
        await jest.advanceTimersByTimeAsync(MINUTE);
        expect(c.sent).toEqual([TEXT]);
        c.unmount();
    });

    it('is this phone\'s own when the PC saved it as it was sent, however old the last read', async () => {
        const c = await chat(lost);
        await jest.advanceTimersByTimeAsync(20 * MINUTE);
        c.saveOnPc(minutesAgo(0));
        c.send();
        await settle();
        expect(c.kept).toEqual([]);
        expect(c.shown()).toBe(1);
        c.unmount();
    });

    it.each([
        [30, []],
        [0, ['queue.errorSameText']],
    ])('after a restart a send from 30 minutes ago is matched by its own time (saved %s minutes ago)', async (savedAgo, why) => {
        const c = await chat(lost);
        noteUndecided('c', { text: TEXT, known: [1, 2], fresh: false, at: minutesAgo(30) });
        c.saveOnPc(minutesAgo(savedAgo));
        const reasons: (string | undefined)[] = [];
        resumeUndecided(c.deps, 'c', (_text, error) => reasons.push(error?.messageKey));
        await settle();
        expect(reasons).toEqual(why);
        expect(undecidedOf('c')).toEqual([]);
        expect(c.sent).toEqual([]);
        c.unmount();
    });

    it('still counts as old after this phone changed its own copy of the chat', async () => {
        const c = await chat(refusals[0]!);
        await jest.advanceTimersByTimeAsync(60_000);
        c.setReachable(false);
        c.send();
        await settle();
        c.saveOnPc(minutesAgo(10));
        c.send();
        c.setReachable(true);
        await settle();
        expect(c.why.at(-1)).toBe('queue.errorSameText');
        c.unmount();
    });
});

describe('a message sent before this phone had read the chat', () => {
    const before = [message(1, 'user', 'First?'), message(2, 'assistant', 'One.')];
    const sent = { known: null, at: before[0]!.created_at, text: TEXT };

    it('is never certain from equal text alone, wherever it stands in the chat', () => {
        const same = message(3, 'user', TEXT);
        expect(findSaved(sent, [...before, same])).toEqual({ id: 3, certain: false });
        expect(findSaved(sent, [...before, same, message(4, 'assistant', 'Two.'), message(5, 'user', 'Third?')])).toEqual({ id: 3, certain: false });
    });

    it('is missing when the chat has no such text', () => {
        expect(findSaved(sent, before)).toBeNull();
    });
});
