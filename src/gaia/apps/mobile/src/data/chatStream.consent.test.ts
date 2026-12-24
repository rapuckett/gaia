// Copyright(C) 2026 Advanced Micro Devices, Inc. All rights reserved.
// SPDX-License-Identifier: MIT

import AsyncStorage from '@react-native-async-storage/async-storage';
import { QueryClient, QueryClientProvider, QueryObserver } from '@tanstack/react-query';
import { act, renderHook } from '@testing-library/react-native';
import { createElement, type ReactNode } from 'react';
import { AppState, type AppStateStatus } from 'react-native';

import type { GaiaClient, Message, MessageList, StreamEvent } from '@/api/client.types';
import { createFakeClient } from '@/api/fake';
import { flushHeld, queueUnsent, useComposerQueueStore } from '@/features/composer/composerQueue';
import { withCloudConsent } from '@/features/cloud-consent/guard';
import { enqueue } from '@webui/utils/messageQueue';
import { resetCloudConsentForTest } from '@/state/cloudConsent';
import { answerConsent, cancelConsentAsks, useCloudConsentPrompt } from '@/state/cloudConsentPrompt';
import { readTurn } from '@/state/chatStreams';
import { useConnectionStore } from '@/state/connection';

import { attachTurn, dropAllTurns, resendTurn, sendTurn, useChatActions } from './chatStream';
import { GaiaClientProvider } from './GaiaClientProvider';
import { queryKeys } from './queries';

const saved: Message[] = [
    { id: 1, session_id: 'c', role: 'user', content: 'First?', created_at: '2026-12-23T00:00:00Z', rag_sources: null },
    { id: 2, session_id: 'c', role: 'assistant', content: 'One.', created_at: '2026-12-23T00:00:01Z', rag_sources: null },
];

function chat() {
    const sent: string[] = [];
    const base = {
        ...createFakeClient(),
        getSession: async () => ({ id: 'c', inference_remote: true, inference_provider: 'fireworks', inference_provider_name: 'Fireworks AI', effective_model: 'm' }),
        getMessages: async (): Promise<MessageList> => ({ messages: [...saved], total: saved.length }),
        async *sendMessage(_id: string, text: string): AsyncGenerator<StreamEvent> {
            sent.push(text);
            yield { type: 'done' } as StreamEvent;
        },
        async *attachToRun(): AsyncGenerator<StreamEvent> {},
    } as unknown as GaiaClient;
    const queryClient = new QueryClient({ defaultOptions: { queries: { retry: false } } });
    const key = queryKeys.messages('c');
    const unmount = new QueryObserver(queryClient, { queryKey: key, queryFn: () => base.getMessages('c') }).subscribe(() => {});
    const deps = { client: withCloudConsent(base, 'pc-1'), queryClient };
    return { deps, sent, unmount, shown: () => queryClient.getQueryData<MessageList>(key)?.messages.map((m) => m.content) };
}

const settle = async () => {
    for (let i = 0; i < 8; i++) await new Promise((resolve) => setTimeout(resolve, 0));
};
const asks = () => useCloudConsentPrompt.getState().asks;
const answer = async (go: boolean) => {
    answerConsent(asks()[0]!.key, go);
    await settle();
};
const draft = () => useComposerQueueStore.getState().drafts.c;

describe('a message waiting on the cloud question', () => {
    beforeEach(async () => {
        await AsyncStorage.clear();
        resetCloudConsentForTest();
        useConnectionStore.setState({ connection: { baseUrl: 'https://pc', pcId: 'pc-1' } });
        useComposerQueueStore.setState({ byChat: {}, drafts: {}, returning: [], busy: [], notSent: [] });
    });
    afterEach(() => {
        dropAllTurns();
        cancelConsentAsks();
    });

    it('Cancel takes it out of the chat and puts it back in the box, ahead of what was typed since', async () => {
        const c = chat();
        await settle();
        sendTurn(c.deps, 'c', 'Second?', { keep: (text, error) => queueUnsent('c', text, error) });
        await settle();
        expect(c.shown()).toEqual(['First?', 'One.', 'Second?']);
        useComposerQueueStore.setState({ drafts: { c: 'typed since' } });
        await answer(false);
        expect(c.shown()).toEqual(['First?', 'One.']);
        expect(draft()).toBe('Second?\n\ntyped since');
        expect(useComposerQueueStore.getState()).toMatchObject({ notSent: ['c'], byChat: { c: [] } });
        expect(readTurn('c')).toMatchObject({ status: 'idle', error: null });
        expect(c.sent).toEqual([]);
        c.unmount();
    });

    it('Continue sends it once', async () => {
        const c = chat();
        await settle();
        sendTurn(c.deps, 'c', 'Second?');
        await settle();
        await answer(true);
        expect(c.sent).toEqual(['Second?']);
        c.unmount();
    });

    it('Cancel on a question asked again brings the replaced exchange back', async () => {
        const c = chat();
        await settle();
        resendTurn(c.deps, 'c', 'First, edited?', (text, error) => queueUnsent('c', text, error), 1);
        await settle();
        expect(c.shown()).toEqual(['First, edited?']);
        await answer(false);
        expect(c.shown()).toEqual(['First?', 'One.']);
        expect(draft()).toBe('First, edited?');
        c.unmount();
    });

    it('Cancel on a queued message returns the whole line to the box, in order, asking once', async () => {
        const c = chat();
        await settle();
        useComposerQueueStore.setState({ byChat: { c: enqueue(enqueue([], 'one', 'queued'), 'two', 'queued') } });
        const flushed = flushHeld('c', (id, text) =>
            new Promise<boolean>((resolve, reject) => {
                sendTurn(c.deps, id, text, { onQueuedOutcome: (o) => (o.taken ? resolve(true) : reject(o.error)) });
            }));
        await settle();
        await answer(false);
        await flushed;
        expect(draft()).toBe('one\n\ntwo');
        expect(asks()).toEqual([]);
        expect(c.sent).toEqual([]);
        c.unmount();
    });

    it('a sender without a queue is told, before its turn ends', async () => {
        const c = chat();
        await settle();
        const told: string[] = [];
        sendTurn(c.deps, 'c', 'Spoken', { onDeclined: (text) => told.push(`${text}:${readTurn('c').status}`) });
        await settle();
        await answer(false);
        expect(told).toEqual(['Spoken:connecting']);
        expect(readTurn('c')).toMatchObject({ status: 'idle', error: null });
        expect(c.shown()).toEqual(['First?', 'One.']);
        c.unmount();
    });

    it('moving to another PC drops the question and sends nothing', async () => {
        const c = chat();
        await settle();
        sendTurn(c.deps, 'c', 'Second?');
        await settle();
        dropAllTurns();
        await settle();
        expect(asks()).toEqual([]);
        expect(c.sent).toEqual([]);
        c.unmount();
    });

    it('attaching to a turn already running asks nothing', async () => {
        const c = chat();
        attachTurn(c.deps, 'c');
        await settle();
        expect(asks()).toEqual([]);
        c.unmount();
    });
});

describe('the app coming back while the question is open', () => {
    it('keeps the message waiting', async () => {
        let change: (state: AppStateStatus) => void = () => undefined;
        jest.spyOn(AppState, 'addEventListener').mockImplementation((_e, listener) => {
            change = listener as typeof change;
            return { remove: () => undefined } as ReturnType<typeof AppState.addEventListener>;
        });
        resetCloudConsentForTest();
        await AsyncStorage.clear();
        const c = chat();
        const hook = await renderHook(() => useChatActions('c'), {
            wrapper: ({ children }: { children: ReactNode }) =>
                createElement(QueryClientProvider, { client: c.deps.queryClient }, createElement(GaiaClientProvider, { client: c.deps.client } as Parameters<typeof GaiaClientProvider>[0], children)),
        });
        await act(settle);
        await act(async () => void hook.result.current.send('Second?'));
        await act(settle);
        expect(asks()).toHaveLength(1);
        await act(async () => {
            change('background');
            change('active');
            await settle();
        });
        expect(asks()).toHaveLength(1);
        await act(() => answer(true));
        expect(c.sent).toEqual(['Second?']);
        await hook.unmount();
        c.unmount();
    });
});
