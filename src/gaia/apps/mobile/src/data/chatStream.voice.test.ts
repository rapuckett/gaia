// Copyright(C) 2026 Advanced Micro Devices, Inc. All rights reserved.
// SPDX-License-Identifier: MIT

import { QueryClient } from '@tanstack/react-query';

import type { StreamEvent } from '@/api/client.types';
import { GaiaStreamDroppedError } from '@/api/errors';
import { createFakeClient } from '@/api/fake';
import { readTurn, writeTurn } from '@/state/chatStreams';

import { detachTurn, sendTurn } from './chatStream';

async function settle(): Promise<void> {
    for (let i = 0; i < 10; i++) await jest.advanceTimersByTimeAsync(1);
}

const CHUNK: StreamEvent = { type: 'chunk', content: '<spoken>Hi.</spoken>' };
const DONE: StreamEvent = { type: 'done', message_id: 2, content: '<spoken>Hi.</spoken>' };

describe('a voice turn', () => {
    beforeEach(() => jest.useFakeTimers({ doNotFake: ['nextTick', 'queueMicrotask'] }));
    afterEach(() => jest.useRealTimers());

    it('sends reply_style voice, and the tap sees each event once, after the chat has applied it', async () => {
        const client = createFakeClient({ replies: [CHUNK, DONE] });
        const queryClient = new QueryClient({ defaultOptions: { queries: { retry: false, gcTime: Infinity } } });
        const seen: { type: string; liveText: string }[] = [];
        const tap = (e: StreamEvent) => seen.push({ type: e.type, liveText: readTurn('v1').liveText });
        try {
            expect(sendTurn({ client, queryClient }, 'v1', 'hello', { replyStyle: 'voice', tap })).toBe(true);
            await settle();
            expect(client.sent).toEqual([{ sessionId: 'v1', message: 'hello', replyStyle: 'voice' }]);
            expect(seen).toEqual([
                { type: 'chunk', liveText: '<spoken>Hi.</spoken>' },
                { type: 'done', liveText: '<spoken>Hi.</spoken>' },
            ]);
        } finally {
            detachTurn('v1');
            writeTurn('v1', null);
            queryClient.clear();
        }
    });

    it('an ordinary send has no reply style and needs no tap', async () => {
        const client = createFakeClient({ replies: [DONE] });
        const queryClient = new QueryClient({ defaultOptions: { queries: { retry: false, gcTime: Infinity } } });
        try {
            sendTurn({ client, queryClient }, 'v2', 'hello');
            await settle();
            expect(client.sent).toEqual([{ sessionId: 'v2', message: 'hello' }]);
        } finally {
            detachTurn('v2');
            writeTurn('v2', null);
            queryClient.clear();
        }
    });

    it('a re-attach replays the turn, and the tap does not see the replayed events again', async () => {
        const client = createFakeClient();
        client.sendMessage = async function* () {
            yield CHUNK;
            throw new GaiaStreamDroppedError(new Error('dropped'));
        };
        client.attachToRun = async function* () {
            yield CHUNK;
            yield DONE;
        };
        const queryClient = new QueryClient({ defaultOptions: { queries: { retry: false, gcTime: Infinity } } });
        const seen: string[] = [];
        try {
            sendTurn({ client, queryClient }, 'v3', 'hello', { replyStyle: 'voice', tap: (e) => seen.push(e.type) });
            await settle();
            await jest.advanceTimersByTimeAsync(30_000);
            expect(seen).toEqual(['chunk', 'done']);
        } finally {
            detachTurn('v3');
            writeTurn('v3', null);
            queryClient.clear();
        }
    });
});
