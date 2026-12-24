// Copyright(C) 2026 Advanced Micro Devices, Inc. All rights reserved.
// SPDX-License-Identifier: MIT

import AsyncStorage from '@react-native-async-storage/async-storage';
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { act, renderHook } from '@testing-library/react-native';
import { createElement, type ReactNode } from 'react';

import type { GaiaClient } from '@/api/client.types';
import { GaiaConsentDeclinedError } from '@/api/errors';
import { createHttpClient } from '@/api/http';
import { GaiaClientProvider } from '@/data';
import { dropAllTurns, useChatActions } from '@/data/chatStream';
import { useAddPcPath } from '@/data/files';
import { queueUnsent, useComposerQueueStore } from '@/features/composer/composerQueue';
import { readTurn } from '@/state/chatStreams';
import { useUndecidedStore } from '@/state/undecidedSends';
import { allowCloud, resetCloudConsentForTest } from '@/state/cloudConsent';
import { answerConsent, cancelConsentAsks, useCloudConsentPrompt } from '@/state/cloudConsentPrompt';
import { useConnectionStore } from '@/state/connection';
import { createRecordingFetch, jsonResponse, streamResponse, type RecordedCall, type Responder } from '@/test-support/fakeFetch';

import { withCloudConsent } from './guard';

const SECRET = 'the quarterly numbers';
/** As the PC sends them: every place field null when it can't tell. */
const place = (kind: string, remote: boolean | null, provider: string | null) => ({
    [`${kind}_remote`]: remote,
    [`${kind}_provider`]: provider,
    [`${kind}_provider_name`]: provider && 'Fireworks AI',
    [`${kind}_provider_network`]: null,
});
const PLACES = { cloud: [true, 'fireworks'], hybrid: [true, null], unknown: [null, null] } as const;

function phone(where: keyof typeof PLACES, answers: (call: RecordedCall) => ReturnType<Responder> | undefined = () => undefined) {
    const [remote, provider] = PLACES[where];
    const fields = place('inference', remote, provider);
    const { fetch, calls } = createRecordingFetch((call) => {
        const special = answers(call);
        if (special) return special;
        if (call.method === 'GET' && /\/api\/sessions\/\w+$/.test(call.url)) return jsonResponse({ id: 'c', title: 'Costs', effective_model: 'm', ...fields });
        if (call.method === 'GET' && call.url.includes('/active')) return jsonResponse({ provider: 'local', model: 'm', remote: remote === true, ...fields, ...place('images', remote, provider) });
        if (call.url.endsWith('/api/chat/send')) return streamResponse(['data: {"type":"done"}\n\n']);
        return jsonResponse({ id: 'd', status: 'ok' });
    });
    return { client: withCloudConsent(createHttpClient({ baseUrl: 'https://pc', fetch }), 'pc-1'), left: () => calls.filter((c) => c.method !== 'GET') };
}

const settle = async () => {
    for (let i = 0; i < 10; i++) await new Promise((resolve) => setTimeout(resolve, 0));
};
const within = (client: GaiaClient) => {
    const queryClient = new QueryClient({ defaultOptions: { queries: { retry: false }, mutations: { retry: false } } });
    return function Providers({ children }: { children: ReactNode }) {
        return createElement(QueryClientProvider, { client: queryClient }, createElement(GaiaClientProvider, { client } as Parameters<typeof GaiaClientProvider>[0], children));
    };
};
const turn = (replyStyle?: 'voice', chat = 'c') => async (c: GaiaClient) => {
    for await (const event of c.sendMessage(chat, SECRET, { replyStyle })) void event;
};
const SENDS: [string, (c: GaiaClient) => Promise<unknown>][] = [
    ['a typed or queued message', turn()],
    ['a spoken message', turn('voice')],
    ['a message for the running reply', (c) => c.sendFollowUp('c', SECRET)],
    ['a file', (c) => c.uploadDocument({ name: `${SECRET}.pdf`, uri: 'file:///a.pdf', size: 1, mimeType: 'application/pdf', file: new Blob([SECRET]) } as never)],
    ['a file on the PC', (c) => c.uploadDocumentByPath(`/home/me/${SECRET}.pdf`, 'c', { batch: { files: 1 } })],
    ['a goal', (c) => c.createGoal({ title: SECRET } as never)],
];
const CASES = SENDS.flatMap(([name, send]) => (Object.keys(PLACES) as (keyof typeof PLACES)[]).map((where) => [name, where, send] as const));

describe('what leaves the phone before a yes', () => {
    beforeEach(async () => {
        cancelConsentAsks();
        await AsyncStorage.clear();
        resetCloudConsentForTest();
        useConnectionStore.setState({ connection: { baseUrl: 'https://pc', pcId: 'pc-1' } });
    });

    it.each(CASES)('nothing of %s, with the model on: %s', async (_name, where, send) => {
        const { client, left } = phone(where);
        const canceled = expect(send(client)).rejects.toBeInstanceOf(GaiaConsentDeclinedError);
        await settle();
        const { asks } = useCloudConsentPrompt.getState();
        expect(asks).toHaveLength(1);
        expect(left()).toEqual([]);
        answerConsent(asks[0]!.key, false);
        await canceled;
        await settle();
        expect(left()).toEqual([]);
    });

    it.each(CASES.filter(([name]) => name !== 'a file'))('a yes sends %s once, with the model on: %s', async (_name, where, send) => {
        const { client, left } = phone(where);
        const done = send(client);
        await settle();
        answerConsent(useCloudConsentPrompt.getState().asks[0]!.key, true);
        await done;
        expect(left()).toHaveLength(1);
        expect(String(left()[0]!.body)).toContain(SECRET);
    });

    describe('of two chats at once', () => {
        const open = () => useCloudConsentPrompt.getState().asks;
        const start = async (where: keyof typeof PLACES) => {
            const { client, left } = phone(where);
            const outcome = (chat: string) => turn(undefined, chat)(client).then(() => 'sent', (err: unknown) => (err instanceof GaiaConsentDeclinedError ? 'declined' : 'failed'));
            const sends = [outcome('a'), outcome('b')];
            await settle();
            return { sends, went: () => left().map((c) => (JSON.parse(c.body as string) as { session_id: string }).session_id) };
        };
        const reply = async (go: boolean) => {
            answerConsent(open()[0]!.key, go);
            await settle();
        };

        it('one named provider: only the first is asked about, and the remembered yes lets the second go', async () => {
            const { sends, went } = await start('cloud');
            expect(open().map((a) => a.chat?.id)).toEqual(['a']);
            expect(went()).toEqual([]);
            await reply(true);
            expect(open()).toEqual([]);
            expect(await Promise.all(sends)).toEqual(['sent', 'sent']);
            expect(went().sort()).toEqual(['a', 'b']);
        });

        it.each(['unknown', 'hybrid'] as const)('a place whose yes is not remembered (%s): each chat has its own question', async (where) => {
            const { sends, went } = await start(where);
            expect(open().map((a) => a.chat?.id)).toEqual(['a']);
            const first = open()[0]!.key;
            await reply(true);
            expect(went()).toEqual(['a']);
            expect(open().map((a) => a.chat?.id)).toEqual(['b']);
            // Another key is another sheet, so its Continue is armed afresh.
            expect(open()[0]!.key).not.toBe(first);
            await reply(true);
            expect(await Promise.all(sends)).toEqual(['sent', 'sent']);
            expect(went()).toEqual(['a', 'b']);
        });

        it.each(['cloud', 'unknown'] as const)('Cancel declines only the named chat (%s)', async (where) => {
            const { sends, went } = await start(where);
            await reply(false);
            expect(await sends[0]).toBe('declined');
            expect(open().map((a) => a.chat?.id)).toEqual(['b']);
            expect(went()).toEqual([]);
            await reply(true);
            expect(await sends[1]).toBe('sent');
            expect(went()).toEqual(['b']);
        });
    });

    describe('of calls that each need their own answer', () => {
        const outcome = (done: Promise<unknown>) => done.then(() => 'sent', () => 'declined');
        const reply = async (go: boolean) => {
            answerConsent(useCloudConsentPrompt.getState().asks[0]!.key, go);
            await settle();
        };

        it('two jobs started before the sheet appears: a yes to one sends only that one', async () => {
            const { client, left } = phone('unknown');
            const jobs = [outcome(client.runSchedule('one')), outcome(client.runSchedule('two'))];
            await settle();
            await reply(true);
            expect(left()).toHaveLength(1);
            expect(useCloudConsentPrompt.getState().asks).toHaveLength(1);
            await reply(false);
            expect(await Promise.all(jobs)).toEqual(['sent', 'declined']);
            expect(left()).toHaveLength(1);
        });

        it('compacting a chat and messaging it: a yes to one is no yes to the other', async () => {
            const { client, left } = phone('unknown');
            const both = [outcome(client.compactChat('c', 8192)), outcome(turn()(client))];
            await settle();
            await reply(true);
            expect(left().map((c) => c.url)).toEqual([expect.stringContaining('compact')]);
            await reply(false);
            expect(await Promise.all(both)).toEqual(['sent', 'declined']);
            expect(left()).toHaveLength(1);
        });

        const addPath = async (browse: number) => {
            const { client, left } = phone('unknown', (call) => {
                if (call.url.includes('/browse')) return jsonResponse(browse === 200 ? { entries: [] } : { detail: 'Not found' }, browse);
                if (call.method === 'POST' && call.url.includes('upload-path')) return jsonResponse({ detail: { status: 'is_folder', message: 'folder' } }, 400);
                if (call.url.includes('index-folder')) return jsonResponse({ indexed: 0, failed: 0, documents: [], errors: [] });
                return undefined;
            });
            const hook = await renderHook(() => useAddPcPath(), { wrapper: within(client) });
            await act(async () => {
                hook.result.current.mutate({ path: '/home/me/notes', readChatId: 'c', chatId: null });
                await settle();
            });
            return { left, folders: () => left().filter((c) => c.url.includes('index-folder')), hook };
        };
        const adding = () => useCloudConsentPrompt.getState().asks.map((a) => a.adding);

        it('a yes to a file that turns out to be a folder: asks for the folder', async () => {
            const { folders, hook } = await addPath(404);
            expect(adding()).toEqual(['file']);
            await act(() => reply(true));
            expect(folders()).toEqual([]);
            expect(adding()).toEqual(['folder']);
            await act(() => reply(true));
            expect(folders()).toHaveLength(1);
            expect(adding()).toEqual([]);
            await hook.unmount();
        });

        it('a yes to a folder covers it: asks once', async () => {
            const { folders, hook } = await addPath(200);
            expect(adding()).toEqual(['folder']);
            await act(() => reply(true));
            expect(adding()).toEqual([]);
            expect(folders()).toHaveLength(1);
            await hook.unmount();
        });
    });

    describe('when its chat is left', () => {
        const asks = () => useCloudConsentPrompt.getState().asks;
        const reply = (go: boolean) =>
            act(async () => {
                answerConsent(asks()[0]!.key, go);
                await settle();
            });
        const rows = () => (useComposerQueueStore.getState().byChat.a ?? []).map(({ text, state }) => ({ text, state }));
        /** Chat A, open as its screen has it, with its message just sent. */
        const sendInA = async (client: GaiaClient) => {
            const wrapper = within(client);
            const a = await renderHook(() => useChatActions('a'), { wrapper });
            await act(async () => {
                await settle();
                a.result.current.send(SECRET, (text, error) => queueUnsent('a', text, error));
            });
            /** Open B, as a tap in the drawer does. */
            const toB = async () => {
                await a.unmount();
                const b = await renderHook(() => useChatActions('b'), { wrapper });
                await act(settle);
                return b;
            };
            return { toB };
        };

        beforeEach(() => {
            useComposerQueueStore.setState({ byChat: {}, drafts: {}, returning: [], busy: [], notSent: [] });
            useUndecidedStore.setState({ byChat: {}, gone: [] });
        });
        afterEach(() => act(() => dropAllTurns()));

        it('with the question open: it stays, names that chat, and a yes sends the message once', async () => {
            const { client, left } = phone('cloud');
            const { toB } = await sendInA(client);
            await act(settle);
            expect(asks()).toHaveLength(1);
            const b = await toB();
            expect(asks().map((x) => x.chat?.id)).toEqual(['a']);
            expect(left()).toEqual([]);
            await reply(true);
            expect(left().map((c) => (JSON.parse(c.body as string) as { session_id: string }).session_id)).toEqual(['a']);
            // Let go of once GAIA has it, as any chat that isn't open.
            expect(readTurn('a').status).toBe('idle');
            expect(rows()).toEqual([]);
            expect(useUndecidedStore.getState().byChat.a ?? []).toEqual([]);
            await b.unmount();
        });

        it('with the question open: Cancel keeps the message as Not sent', async () => {
            const { client, left } = phone('unknown');
            const { toB } = await sendInA(client);
            await act(settle);
            const b = await toB();
            await reply(false);
            expect(left()).toEqual([]);
            expect(rows()).toEqual([{ text: SECRET, state: 'failed' }]);
            await b.unmount();
        });

        it('while the place is checked, with the provider already allowed: the message goes, once', async () => {
            let checked: () => void = () => undefined;
            let slow = false;
            const { client, left } = phone('cloud', (call) => {
                if (!slow || call.method !== 'GET' || !call.url.endsWith('/api/sessions/a')) return undefined;
                return new Promise((resolve) => (checked = () => resolve(jsonResponse({ id: 'a', effective_model: 'm', ...place('inference', true, 'fireworks') }))));
            });
            await allowCloud('pc-1', 'fireworks', 'Fireworks AI');
            slow = true;
            const { toB } = await sendInA(client);
            await act(settle);
            const b = await toB();
            expect(left()).toEqual([]);
            slow = false;
            await act(async () => {
                checked();
                await settle();
            });
            expect(asks()).toEqual([]);
            expect(left()).toHaveLength(1);
            await b.unmount();
        });

        it('moving to another PC still drops it', async () => {
            const { client, left } = phone('cloud');
            const { toB } = await sendInA(client);
            await act(settle);
            const b = await toB();
            await act(async () => {
                dropAllTurns();
                await settle();
            });
            expect(asks()).toEqual([]);
            expect(left()).toEqual([]);
            await b.unmount();
        });
    });
});
