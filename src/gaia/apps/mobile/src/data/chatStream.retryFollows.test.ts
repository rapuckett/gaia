// Copyright(C) 2026 Advanced Micro Devices, Inc. All rights reserved.
// SPDX-License-Identifier: MIT

import { QueryClient, QueryObserver } from '@tanstack/react-query';

import type { Message, StreamEvent } from '@/api/client.types';
import { RETRY_LOOK_LIMIT_MS } from '@/api/constants';
import { GaiaApiError, GaiaNetworkError, GaiaUnreachableError } from '@/api/errors';
import { createFakeClient } from '@/api/fake';
import { IDLE_TURN, markPromptResolved, readTurn, useChatStreamStore, writeTurn } from '@/state/chatStreams';

import { attachTurn, checkWaitingRetry, dropAllTurns, resendTurn, retryLastTurn } from './chatStream';
import { queryKeys } from './queries';

const QUESTION = 'What is in the report?';
const ANSWER = 'It lists the costs.';
const OTHER = 'Asked on the PC';

const message = (id: number, role: Message['role'], content: string, more: Partial<Message> = {}): Message => ({
    id, session_id: 'c', role, content, created_at: '2026-12-23T00:00:00Z', rag_sources: null, ...more,
});
const offline = () => new GaiaNetworkError('http://pc', new Error('offline'));
const busy = () => new GaiaApiError(409, 'A chat request is already in progress for this session.');

async function settle(): Promise<void> {
    for (let i = 0; i < 20; i++) await jest.advanceTimersByTimeAsync(1);
}

/** A PC whose chat ends on the question, and a phone showing that it lost the PC during the reply. */
async function lostPc(saved: Message[] = [message(1, 'user', QUESTION)]) {
    const pc = {
        saved: [...saved],
        running: false,
        reachable: true,
        sent: [] as [string, number | undefined][],
        attached: 0,
        /** What the running turn sent so far. */
        replay: [] as StreamEvent[],
        /** Runs as each request arrives, before it is answered. */
        onRead: () => {},
        onSend: () => {},
        onAttach: () => {},
        end: () => {},
    };
    let ended!: () => void;
    const over = new Promise<void>((resolve) => (ended = resolve));
    pc.end = () => {
        pc.saved.push(message(90, 'assistant', ANSWER));
        pc.running = false;
        ended();
    };
    const client = {
        ...createFakeClient(),
        async getActiveRuns() {
            if (!pc.reachable) throw offline();
            return { session_ids: pc.running ? ['c'] : [], queued: [], awaiting_user: {} };
        },
        async getMessages() {
            if (!pc.reachable) throw offline();
            pc.onRead();
            return { messages: [...pc.saved], total: pc.saved.length };
        },
        async *sendMessage(_id: string, text: string, options?: { replaceFrom?: number }): AsyncGenerator<StreamEvent> {
            pc.onSend();
            if (pc.running) throw busy();
            pc.sent.push([text, options?.replaceFrom]);
            pc.saved.push(message(91, 'user', text), message(92, 'assistant', ANSWER));
            yield { type: 'chunk', content: ANSWER };
            yield { type: 'done', message_id: 92, content: ANSWER };
        },
        async *attachToRun(): AsyncGenerator<StreamEvent> {
            pc.onAttach();
            if (!pc.running) return;
            pc.attached += 1;
            yield* pc.replay;
            await over;
            yield { type: 'done', message_id: 90, content: ANSWER };
        },
    };
    const queryClient = new QueryClient({ defaultOptions: { queries: { retry: false } } });
    const unmount = new QueryObserver(queryClient, { queryKey: queryKeys.messages('c'), queryFn: () => client.getMessages() }).subscribe(() => {});
    await settle();
    const error = new GaiaUnreachableError(offline());
    writeTurn('c', { ...IDLE_TURN, error });
    const keep = jest.fn();
    const deps = { client, queryClient };
    return {
        pc, deps, keep, error, unmount,
        tryAgain: (replyId: number | null = null) => retryLastTurn(deps, 'c', replyId, keep),
        shown: () => queryClient.getQueryData<{ messages: Message[] }>(queryKeys.messages('c'))!.messages.map((m) => m.content),
    };
}

describe('Try again after the phone lost the PC during a reply', () => {
    beforeEach(() => jest.useFakeTimers());
    afterEach(() => {
        dropAllTurns();
        jest.useRealTimers();
    });

    it('follows the reply the PC is still writing, and sends and keeps nothing', async () => {
        const c = await lostPc();
        c.pc.running = true;
        c.pc.replay = [{ type: 'chunk', content: 'It lists' }];
        await expect(c.tryAgain()).resolves.toBe(false);
        await settle();
        expect(readTurn('c')).toMatchObject({ status: 'streaming', liveText: 'It lists', error: null });
        c.pc.end();
        await settle();
        expect(readTurn('c')).toMatchObject({ status: 'idle', error: null });
        expect(c.shown()).toEqual([QUESTION, ANSWER]);
        expect(c.pc.sent).toEqual([]);
        expect(c.keep).not.toHaveBeenCalled();
        c.unmount();
    });

    it('shows a turn that has sent nothing yet as running', async () => {
        const c = await lostPc();
        c.pc.running = true;
        await c.tryAgain();
        await settle();
        expect(readTurn('c')).toMatchObject({ status: 'connecting', error: null });
        c.unmount();
    });

    it('shows a request the running turn waits on', async () => {
        const c = await lostPc();
        c.pc.running = true;
        c.pc.replay = [{ type: 'permission_request', confirm_id: 'p1', tool: 'write_file' } as StreamEvent];
        markPromptResolved('c', 'p1', { state: 'expired' });
        await c.tryAgain();
        await jest.advanceTimersByTimeAsync(15_000);
        expect(readTurn('c').pendingPermission?.confirm_id).toBe('p1');
        expect(readTurn('c').unconfirmed).toBeUndefined();
        expect(useChatStreamStore.getState().resolved.c?.p1).toBeUndefined();
        c.unmount();
    });

    it('follows another try at the same question that the PC started', async () => {
        const c = await lostPc([message(1, 'user', QUESTION), message(2, 'assistant', 'Failed.', { failed: true })]);
        c.pc.saved = [message(3, 'user', QUESTION, { retryOf: 1 })];
        c.pc.running = true;
        await c.tryAgain(2);
        await settle();
        expect(readTurn('c').status).toBe('connecting');
        expect(c.pc.attached).toBe(1);
        expect(c.pc.sent).toEqual([]);
        c.unmount();
    });

    it.each(['before the chat is read', 'after the chat is read'])('shows the saved answer when the reply ends %s', async (when) => {
        const c = await lostPc();
        c.pc.running = true;
        if (when.startsWith('before')) {
            c.pc.onRead = () => {
                c.pc.onRead = () => {};
                c.pc.end();
            };
        } else {
            c.pc.onAttach = () => c.pc.end();
        }
        await c.tryAgain();
        await settle();
        expect(c.shown()).toEqual([QUESTION, ANSWER]);
        expect(readTurn('c')).toMatchObject({ status: 'idle', error: null });
        expect(c.pc.sent).toEqual([]);
        expect(c.keep).not.toHaveBeenCalled();
        c.unmount();
    });

    it('says the chat changed when its question is gone', async () => {
        const c = await lostPc();
        c.pc.saved = [];
        await expect(c.tryAgain()).rejects.toMatchObject({ messageKey: 'chatError.resendStale' });
        c.unmount();
    });

    it('leaves a Resend from the message menu to the queue while the PC is busy', async () => {
        const c = await lostPc();
        c.pc.running = true;
        resendTurn(c.deps, 'c', QUESTION, c.keep, 1);
        await settle();
        expect(c.keep).toHaveBeenCalledTimes(1);
        expect(c.keep).toHaveBeenCalledWith(QUESTION, expect.objectContaining({ status: 409 }), 1);
        c.unmount();
    });

    it('follows a turn for the question that starts as the phone sends', async () => {
        const c = await lostPc();
        c.pc.onSend = () => {
            c.pc.saved = [message(3, 'user', QUESTION, { retryOf: 1 })];
            c.pc.running = true;
        };
        c.pc.replay = [{ type: 'chunk', content: 'It lists' }];
        await c.tryAgain();
        await settle();
        expect(readTurn('c')).toMatchObject({ status: 'streaming', liveText: 'It lists', error: null });
        expect(c.shown()).toEqual([QUESTION]);
        expect(c.pc.sent).toEqual([]);
        expect(c.keep).not.toHaveBeenCalled();
        c.unmount();
    });

    it.each(['before', 'as the phone sends'])('says the chat has moved on when another question started %s', async (when) => {
        const c = await lostPc();
        const start = () => {
            c.pc.saved = [message(1, 'user', QUESTION), message(3, 'user', OTHER)];
            c.pc.running = true;
        };
        if (when === 'before') start();
        else c.pc.onSend = start;
        await expect(c.tryAgain()).rejects.toMatchObject({ messageKey: 'chatError.resendStale' });
        await settle();
        expect(c.shown()).toEqual([QUESTION, OTHER]);
        expect(c.pc.sent).toEqual([]);
        expect(c.pc.attached).toBe(0);
        expect(c.keep).not.toHaveBeenCalled();
        c.unmount();
    });

    it('does not take an edited question for the same one', async () => {
        const c = await lostPc();
        c.pc.saved = [message(3, 'user', 'What is in the other report?', { retryOf: 1 })];
        c.pc.running = true;
        await expect(c.tryAgain()).rejects.toMatchObject({ messageKey: 'chatError.resendStale' });
        expect(c.pc.attached).toBe(0);
        c.unmount();
    });

    it('sends nothing while the PC cannot be reached, and says so', async () => {
        const c = await lostPc();
        c.pc.reachable = false;
        await expect(c.tryAgain()).rejects.toBeInstanceOf(GaiaNetworkError);
        expect(readTurn('c').error).toBe(c.error);
        expect(c.pc.sent).toEqual([]);
        expect(c.keep).not.toHaveBeenCalled();
        // The next tap is not held back by the one that failed.
        c.pc.reachable = true;
        await c.tryAgain();
        await settle();
        expect(c.pc.sent).toEqual([[QUESTION, 1]]);
        c.unmount();
    });

    it('keeps the question to go out later when the PC is busy with something else', async () => {
        const c = await lostPc();
        c.pc.onSend = () => {
            throw busy();
        };
        await expect(c.tryAgain()).resolves.toBe(false);
        await settle();
        expect(readTurn('c')).toMatchObject({ status: 'idle', error: c.error });
        expect(c.shown()).toEqual([QUESTION]);
        expect(c.keep).toHaveBeenCalledTimes(1);
        expect(c.keep).toHaveBeenCalledWith(QUESTION, expect.objectContaining({ status: 409 }), 1, 1);
        c.unmount();
    });

    it('shows the answer that came while the PC refused, and keeps nothing', async () => {
        const c = await lostPc();
        c.pc.onSend = () => {
            c.pc.end();
            throw busy();
        };
        await expect(c.tryAgain()).resolves.toBe(false);
        await settle();
        expect(c.shown()).toEqual([QUESTION, ANSWER]);
        expect(readTurn('c').error).toBeNull();
        expect(c.keep).not.toHaveBeenCalled();
        c.unmount();
    });

    it('shows an answer that replaced the failed reply being retried', async () => {
        const c = await lostPc([message(1, 'user', QUESTION), message(2, 'assistant', 'Failed.', { failed: true })]);
        c.pc.onSend = () => {
            c.pc.saved = [message(3, 'user', QUESTION), message(4, 'assistant', ANSWER)];
            throw busy();
        };
        await expect(c.tryAgain(2)).resolves.toBe(false);
        await settle();
        expect(c.shown()).toEqual([QUESTION, ANSWER]);
        expect(c.keep).not.toHaveBeenCalled();
        c.unmount();
    });

    it('keeps nothing and says so when the PC cannot be reached after it refused', async () => {
        const c = await lostPc();
        c.pc.onSend = () => {
            c.pc.reachable = false;
            throw busy();
        };
        await expect(c.tryAgain()).rejects.toBeInstanceOf(GaiaNetworkError);
        expect(c.keep).not.toHaveBeenCalled();
        c.unmount();
    });

    it('keeps nothing and says so when the PC stops answering after it refused', async () => {
        const c = await lostPc();
        c.pc.onSend = () => {
            c.deps.client.getActiveRuns = () => new Promise<never>(() => {});
            throw busy();
        };
        const failed = c.tryAgain().catch((err: unknown) => err);
        await jest.advanceTimersByTimeAsync(RETRY_LOOK_LIMIT_MS + 100);
        expect(await failed).toBeInstanceOf(GaiaUnreachableError);
        expect(c.keep).not.toHaveBeenCalled();
        c.unmount();
    });

    describe('a question that waits for the PC', () => {
        const check = (c: Awaited<ReturnType<typeof lostPc>>) => checkWaitingRetry(c.deps, 'c', 1, { text: QUESTION, lastSeen: 1 });

        it('goes out while the chat is unchanged, also after a reminder', async () => {
            const c = await lostPc();
            await expect(check(c)).resolves.toBe('send');
            c.pc.saved.push(message(2, 'assistant', 'Stand-up in 5 minutes', { automation: { id: 'r1', kind: 'reminder' } } as unknown as Partial<Message>));
            await expect(check(c)).resolves.toBe('send');
            c.unmount();
        });

        it.each([
            ['under it', [message(1, 'user', QUESTION), message(2, 'assistant', ANSWER)]],
            ['in place of it', [message(3, 'user', QUESTION), message(4, 'assistant', ANSWER)]],
        ])('is done once the answer is saved %s, and the answer shows', async (_where, saved) => {
            const c = await lostPc();
            c.pc.saved = saved;
            await expect(check(c)).resolves.toBe('answered');
            await settle();
            expect(c.shown()).toEqual([QUESTION, ANSWER]);
            expect(readTurn('c').error).toBeNull();
            c.unmount();
        });

        it.each([
            ['unchanged', [message(1, 'user', QUESTION)]],
            ['another try', [message(3, 'user', QUESTION, { retryOf: 1 })]],
        ])('waits for a turn that is answering it (%s)', async (_name, saved) => {
            const c = await lostPc();
            c.pc.saved = saved;
            c.pc.running = true;
            await expect(check(c)).resolves.toBe('running');
            c.unmount();
        });

        it.each([
            ['another question followed', [message(1, 'user', QUESTION), message(3, 'user', OTHER), message(4, 'assistant', 'Yes.')]],
            ['another try failed', [message(1, 'user', QUESTION), message(2, 'assistant', 'No.', { failed: true })]],
            ['it was deleted', []],
        ])('does not go out when %s', async (_name, saved) => {
            const c = await lostPc();
            c.pc.saved = saved;
            await expect(check(c)).resolves.toBe('changed');
            c.unmount();
        });
    });

    it.each([true, false])('does one thing for two quick taps (running: %s)', async (running) => {
        const c = await lostPc();
        c.pc.running = running;
        await Promise.all([c.tryAgain(), c.tryAgain()]);
        await c.tryAgain().catch(() => {});
        await settle();
        expect(c.pc.attached).toBe(running ? 1 : 0);
        expect(c.pc.sent).toEqual(running ? [] : [[QUESTION, 1]]);
        expect(c.keep).not.toHaveBeenCalled();
        c.unmount();
    });

    it('is not held back by a look for a running turn that has heard nothing yet', async () => {
        const c = await lostPc();
        c.pc.running = true;
        attachTurn(c.deps, 'c');
        await settle();
        await c.tryAgain();
        await settle();
        expect(readTurn('c').status).toBe('connecting');
        expect(c.pc.sent).toEqual([]);
        c.unmount();
    });

    it('asks the question once when no turn runs and it has no answer', async () => {
        const c = await lostPc();
        await expect(c.tryAgain()).resolves.toBe(true);
        await settle();
        expect(c.pc.sent).toEqual([[QUESTION, 1]]);
        expect(c.pc.attached).toBe(0);
        expect(readTurn('c').error).toBeNull();
        expect(c.keep).not.toHaveBeenCalled();
        c.unmount();
    });

    it.each(['getActiveRuns', 'getMessages'] as const)('stops waiting after 20 seconds when %s gets no answer, and can be tapped again', async (read) => {
        const c = await lostPc();
        const answers = c.deps.client[read];
        c.deps.client[read] = () => new Promise<never>(() => {});
        const failed = c.tryAgain().catch((err: unknown) => err);
        await jest.advanceTimersByTimeAsync(RETRY_LOOK_LIMIT_MS - 1);
        expect(useChatStreamStore.getState().retrying.c).toBe(true);
        await jest.advanceTimersByTimeAsync(1);
        expect(await failed).toBeInstanceOf(GaiaUnreachableError);
        expect(useChatStreamStore.getState().retrying.c).toBeUndefined();
        expect(c.pc.sent).toEqual([]);
        Object.assign(c.deps.client, { [read]: answers });
        await expect(c.tryAgain()).resolves.toBe(true);
        c.unmount();
    });

    it('does not take a reminder after the question for its answer', async () => {
        const reminder = { automation: { id: 'r1', kind: 'reminder' } } as unknown as Partial<Message>;
        const c = await lostPc([message(1, 'user', QUESTION), message(2, 'assistant', 'Stand-up in 5 minutes', reminder)]);
        await expect(c.tryAgain()).resolves.toBe(true);
        await settle();
        expect(c.pc.sent).toEqual([[QUESTION, 1]]);
        c.unmount();
    });

    it('marks the chat as trying again from the tap until the PC answers', async () => {
        const c = await lostPc();
        const marked = () => !!useChatStreamStore.getState().retrying.c;
        c.pc.running = true;
        const done = c.tryAgain();
        expect(marked()).toBe(true);
        await done;
        expect(marked()).toBe(false);
        c.unmount();
    });
});
