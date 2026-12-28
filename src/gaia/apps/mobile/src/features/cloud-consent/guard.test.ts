// Copyright(C) 2026 Advanced Micro Devices, Inc. All rights reserved.
// SPDX-License-Identifier: MIT

import { readdirSync, readFileSync } from 'node:fs';
import { join } from 'node:path';

import AsyncStorage from '@react-native-async-storage/async-storage';
import ts from 'typescript';

import type { GaiaClient, StreamEvent } from '@/api/client.types';
import { IMAGE_READER_RETRY_MS, IMAGE_READER_TIMEOUT_MS } from '@/api/constants';
import { GaiaApiError, GaiaConsentDeclinedError, GaiaMemoryLocalOnlyError, GaiaNetworkError } from '@/api/errors';
import { createFakeClient } from '@/api/fake';
import { forgetCloudProvider, allowCloud, forgetPcConsent, isCloudAllowed, loadCloudConsent, resetCloudConsentForTest, useCloudConsentStore, wipeCloudConsent } from '@/state/cloudConsent';
import { answerConsent, cancelConsentAsks, isHeldForConsent, useCloudConsentPrompt } from '@/state/cloudConsentPrompt';
import { useConnectionStore } from '@/state/connection';

import { placeOfActive, placeOfChat, placeOfImages, withCloudConsent } from './guard';

const LOCAL = { inference_remote: false, inference_provider: 'lemonade', inference_provider_name: 'Lemonade', effective_model: 'Qwen4' };
const FIREWORKS = { inference_remote: true, inference_provider: 'fireworks', inference_provider_name: 'Fireworks AI', effective_model: 'fireworks.accounts/x/glm' };
const CLAUDE = { inference_remote: true, inference_provider: 'claude', inference_provider_name: 'Anthropic Claude', effective_model: 'claude-x' };
const UNKNOWN = { inference_remote: null, inference_provider: null, inference_provider_name: null, effective_model: null };
const ACTIVE = {
    local: { provider: 'local', model: 'Qwen4', remote: false, inference_remote: false },
    cloud: { provider: 'fireworks', model: 'fireworks.accounts/x/glm', remote: true, provider_name: 'Fireworks AI', inference_remote: true },
    unknown: { provider: 'local', model: null, remote: false, inference_remote: null },
};

/** Every guarded call, stubbed to record that it went out. */
const GUARDED = ['sendFollowUp', 'sendUserInput', 'compactChat', 'retryWith', 'createSchedule', 'editSchedule', 'runSchedule', 'updateScheduleStatus', 'automationAction', 'createGoal', 'approveGoal', 'retryGoal', 'consolidateMemory', 'reconcileMemory', 'uploadDocument', 'uploadDocumentByPath', 'indexFolder', 'reindexDocument'] as const;

function pc(session: object = LOCAL, active: object = ACTIVE.local, key = 'pc-1', extra: Partial<GaiaClient> = {}) {
    const out: string[] = [];
    const state = { session, active };
    const base = {
        ...createFakeClient(),
        getSession: async () => state.session,
        getActiveModel: async () => state.active,
        listProviderModels: async () => ({ provider: 'local', models: [{ id: 'Qwen4' }] }),
        async *sendMessage(): AsyncGenerator<StreamEvent> {
            out.push('sendMessage');
            yield { type: 'done' } as StreamEvent;
        },
        ...Object.fromEntries(GUARDED.map((name) => [name, async () => void out.push(name)])),
        ...extra,
    } as unknown as GaiaClient;
    useConnectionStore.setState({ connection: { baseUrl: 'https://pc', pcId: key } });
    return { client: withCloudConsent(base, key), out, state };
}

const send = async (client: GaiaClient, chat = 'c', signal?: AbortSignal) => {
    const turn = client.sendMessage(chat, 'hi', { signal })[Symbol.asyncIterator]();
    while (!(await turn.next()).done);
};
const settle = async () => {
    for (let i = 0; i < 20; i++) await Promise.resolve();
    await new Promise((resolve) => setTimeout(resolve, 0));
};
const asks = () => useCloudConsentPrompt.getState().asks;
const answer = async (go: boolean) => {
    answerConsent(asks()[0]!.key, go);
    await settle();
};

const CHAT_CALLS: [string, (c: GaiaClient) => Promise<unknown>][] = [
    ['sendMessage', (c) => send(c)],
    ['sendFollowUp', (c) => c.sendFollowUp('c', 'and this')],
    ['sendUserInput', (c) => c.sendUserInput({ session_id: 'c', request_id: 'r', value: 'v' })],
    ['compactChat', (c) => c.compactChat('c', 8192)],
    ['retryWith', (c) => c.retryWith('c', 1, 'fireworks.accounts/x/glm')],
];
const JOB_CALLS: [string, (c: GaiaClient) => Promise<unknown>][] = [
    ['createSchedule', (c) => c.createSchedule({} as never)],
    ['editSchedule', (c) => c.editSchedule('s', {} as never)],
    ['runSchedule', (c) => c.runSchedule('s')],
    ['updateScheduleStatus', (c) => c.updateScheduleStatus('s', 'active')],
    ['automationAction', (c) => c.automationAction('a', 'resume')],
    ['createGoal', (c) => c.createGoal({} as never)],
    ['approveGoal', (c) => c.approveGoal('g')],
    ['retryGoal', (c) => c.retryGoal('g')],
];
const MEMORY_CALLS: [string, (c: GaiaClient) => Promise<unknown>][] = [
    ['consolidateMemory', (c) => c.consolidateMemory()],
    ['reconcileMemory', (c) => c.reconcileMemory()],
];

const FILE_CALLS: [string, (c: GaiaClient, batch?: { files?: number }) => Promise<unknown>][] = [
    ['uploadDocument', (c, batch) => c.uploadDocument({} as never, { batch })],
    ['uploadDocumentByPath', (c, batch) => c.uploadDocumentByPath('/a.pdf', 'c', { batch })],
    ['indexFolder', (c, batch) => c.indexFolder('/a', false, 'c', { batch })],
    ['reindexDocument', (c) => c.reindexDocument('d')],
];
const IMAGES_LOCAL = { ...ACTIVE.local, images_remote: false };

beforeEach(async () => {
    cancelConsentAsks();
    await AsyncStorage.clear();
    resetCloudConsentForTest();
});

describe('withCloudConsent', () => {
    it.each([...CHAT_CALLS, ...JOB_CALLS, ...FILE_CALLS])('%s waits for the answer, then goes', async (name, call) => {
        const { client, out } = pc(FIREWORKS, ACTIVE.cloud);
        const done = call(client);
        await settle();
        expect(out).toEqual([]);
        expect(asks()).toHaveLength(1);
        expect(asks()[0]).toMatchObject({ place: { where: 'cloud', provider: 'fireworks', name: 'Fireworks AI' } });
        await answer(true);
        await done;
        expect(out).toEqual([name]);
        expect(isCloudAllowed('pc-1', 'fireworks')).toBe(!FILE_CALLS.some(([file]) => file === name));
    });

    it.each([...CHAT_CALLS, ...JOB_CALLS, ...FILE_CALLS])('%s never goes out after Cancel, and nothing is remembered', async (_name, call) => {
        const { client, out } = pc(FIREWORKS, ACTIVE.cloud);
        const done = expect(call(client)).rejects.toBeInstanceOf(GaiaConsentDeclinedError);
        await settle();
        await answer(false);
        await done;
        expect(out).toEqual([]);
        expect(isCloudAllowed('pc-1', 'fireworks')).toBe(false);
    });

    it.each([...CHAT_CALLS.filter(([name]) => name !== 'retryWith'), ...JOB_CALLS, ...MEMORY_CALLS, ...FILE_CALLS])('%s goes straight out to a model on the PC', async (name, call) => {
        const { client, out } = pc(LOCAL, IMAGES_LOCAL);
        await call(client);
        expect(out).toEqual([name]);
        expect(asks()).toEqual([]);
    });

    it.each(MEMORY_CALLS)('%s is refused unless the model is on the PC, even for an allowed provider, and never asks', async (_name, call) => {
        await allowCloud('pc-1', 'fireworks', 'Fireworks AI');
        for (const active of [ACTIVE.cloud, ACTIVE.unknown, { ...ACTIVE.local, inference_remote: undefined }]) {
            const { client, out } = pc(LOCAL, active);
            await expect(call(client)).rejects.toBeInstanceOf(GaiaMemoryLocalOnlyError);
            expect(out).toEqual([]);
            expect(asks()).toEqual([]);
        }
    });

    it('memory cleanup stays put when the phone moved to another PC while it looked', async () => {
        const { client, out } = pc();
        const done = expect(client.consolidateMemory()).rejects.toBeInstanceOf(GaiaConsentDeclinedError);
        useConnectionStore.setState({ connection: { baseUrl: 'https://other', pcId: 'pc-2' } });
        await done;
        expect(out).toEqual([]);
    });

    it('asks once per provider, across chats, calls and launches', async () => {
        const { client, out } = pc(FIREWORKS, ACTIVE.cloud);
        const first = send(client);
        await settle();
        await answer(true);
        await first;
        await send(client, 'other');
        await client.createGoal({} as never);
        resetCloudConsentForTest();
        await send(client);
        expect(out).toEqual(['sendMessage', 'sendMessage', 'createGoal', 'sendMessage']);
        expect(asks()).toEqual([]);
    });

    it('asks again when the chat moves to a second provider', async () => {
        const { client, out, state } = pc(FIREWORKS);
        const first = send(client);
        await settle();
        await answer(true);
        await first;
        state.session = CLAUDE;
        const second = send(client);
        await settle();
        expect(out).toHaveLength(1);
        expect(asks()[0]).toMatchObject({ place: { provider: 'claude' } });
        await answer(true);
        await second;
        expect(out).toHaveLength(2);
    });

    it("asks again on a second PC, and removing a PC drops only that PC's answers", async () => {
        const one = pc(FIREWORKS);
        const first = send(one.client);
        await settle();
        await answer(true);
        await first;
        const two = pc(FIREWORKS, ACTIVE.cloud, 'pc-2');
        const second = send(two.client);
        await settle();
        expect(two.out).toEqual([]);
        await answer(true);
        await second;
        await forgetPcConsent('pc-1');
        resetCloudConsentForTest();
        await loadCloudConsent();
        expect([isCloudAllowed('pc-1', 'fireworks'), isCloudAllowed('pc-2', 'fireworks')]).toEqual([false, true]);
    });

    it('Ask again makes the next message ask, after a relaunch too', async () => {
        const { client } = pc(FIREWORKS);
        const first = send(client);
        await settle();
        await answer(true);
        await first;
        await forgetCloudProvider('pc-1', 'fireworks');
        resetCloudConsentForTest();
        const second = expect(send(client)).rejects.toBeInstanceOf(GaiaConsentDeclinedError);
        await settle();
        expect(asks()).toHaveLength(1);
        await answer(false);
        await second;
    });

    it.each([
        ["the PC can't tell", UNKNOWN],
        ['an older PC says nothing', {}],
        ['the provider has no name', { inference_remote: true, inference_provider: null, inference_provider_name: null }],
    ])('asks every time when %s', async (_why, session) => {
        const { client, out } = pc(session);
        for (const n of [1, 2]) {
            const sent = send(client);
            await settle();
            expect(out).toHaveLength(n - 1);
            expect(asks()).toHaveLength(1);
            await answer(true);
            await sent;
        }
        expect(out).toHaveLength(2);
    });

    it('asks about the provider the chat has moved to while the sheet was open', async () => {
        const { client, out, state } = pc(FIREWORKS);
        const sent = send(client);
        await settle();
        state.session = CLAUDE;
        await answer(true);
        expect(out).toEqual([]);
        expect(asks()[0]).toMatchObject({ place: { provider: 'claude' } });
        await answer(true);
        await sent;
        expect(out).toEqual(['sendMessage']);
    });

    it("sends nothing when the PC can't be asked where the chat runs", async () => {
        const { client, out } = pc();
        const failure = new GaiaNetworkError('https://pc', new Error('offline'));
        const base = { ...createFakeClient(), getSession: () => Promise.reject(failure), sendMessage: () => { out.push('sent'); } } as unknown as GaiaClient;
        await expect(send(withCloudConsent(base, 'pc-1'))).rejects.toBe(failure);
        expect(out).toEqual([]);
        expect(client).toBeTruthy();
    });

    it('closes the sheet and sends nothing when the send is abandoned', async () => {
        const { client, out } = pc(FIREWORKS);
        const view = new AbortController();
        const sent = expect(send(client, 'c', view.signal)).rejects.toBeInstanceOf(GaiaConsentDeclinedError);
        await settle();
        expect(isHeldForConsent('c')).toBe(true);
        view.abort();
        await sent;
        expect(asks()).toEqual([]);
        expect(isHeldForConsent('c')).toBe(false);
        expect(out).toEqual([]);
    });

    it('sends nothing once the app has moved to another PC', async () => {
        const { client, out } = pc(FIREWORKS);
        const sent = expect(send(client)).rejects.toBeInstanceOf(GaiaConsentDeclinedError);
        await settle();
        useConnectionStore.setState({ connection: { baseUrl: 'https://other', pcId: 'pc-2' } });
        await answer(true);
        await sent;
        expect(out).toEqual([]);
    });

    it("messages of one chat share a question; another chat's waits, then goes under the remembered yes", async () => {
        const { client, out } = pc(FIREWORKS);
        const all = Promise.all([send(client, 'a'), send(client, 'b'), send(client, 'a')]);
        await settle();
        expect(asks().map((a) => a.chat?.id)).toEqual(['a']);
        await answer(true);
        await all;
        expect(asks()).toEqual([]);
        expect(out).toHaveLength(3);
    });

    it('a job or file never joins the question about a chat', async () => {
        const { client, out } = pc(FIREWORKS, ACTIVE.cloud);
        const chat = expect(send(client, 'a')).rejects.toBeInstanceOf(GaiaConsentDeclinedError);
        await settle();
        const goal = client.createGoal({} as never);
        await settle();
        expect(asks()).toHaveLength(1);
        await answer(false);
        await chat;
        await settle();
        expect(asks()[0]).toMatchObject({ about: 'job' });
        expect(out).toEqual([]);
        await answer(true);
        await goal;
        expect(out).toEqual(['createGoal']);
    });

    it('a send abandoned while it waits never asks or goes', async () => {
        const { client, out } = pc(FIREWORKS);
        const first = send(client, 'a');
        await settle();
        const view = new AbortController();
        const second = expect(send(client, 'b', view.signal)).rejects.toBeInstanceOf(GaiaConsentDeclinedError);
        await settle();
        view.abort();
        await second;
        expect(asks()).toHaveLength(1);
        await answer(true);
        await first;
        expect(out).toEqual(['sendMessage']);
    });

    it('moving to another PC drops the waiting send with the open question', async () => {
        const { client, out } = pc(UNKNOWN);
        const both = ['a', 'b'].map((chat) => expect(send(client, chat)).rejects.toBeInstanceOf(GaiaConsentDeclinedError));
        await settle();
        cancelConsentAsks();
        await Promise.all(both);
        expect(asks()).toEqual([]);
        expect(out).toEqual([]);
    });

    it('only a new message counts as held, so a running reply still reconnects', async () => {
        const { client } = pc(FIREWORKS);
        for (const [, call] of CHAT_CALLS.filter(([name]) => name !== 'sendMessage')) {
            const refused = expect(call(client)).rejects.toBeInstanceOf(GaiaConsentDeclinedError);
            await settle();
            expect(asks()).toHaveLength(1);
            expect(isHeldForConsent('c')).toBe(false);
            await answer(false);
            await refused;
        }
    });

    it('a save that fails leaves "Ask again" to be tapped again, and forgetting a PC asks again at once', async () => {
        jest.spyOn(console, 'warn').mockImplementation(() => undefined);
        await loadCloudConsent();
        await allowCloud('pc-1', 'fireworks', 'Fireworks AI');
        const failNextSave = () => void jest.mocked(AsyncStorage.setItem).mockRejectedValueOnce(new Error('disk full'));
        failNextSave();
        await expect(forgetCloudProvider('pc-1', 'fireworks')).rejects.toThrow('disk full');
        expect(isCloudAllowed('pc-1', 'fireworks')).toBe(true);
        failNextSave();
        await expect(forgetPcConsent('pc-1')).rejects.toThrow('disk full');
        expect(isCloudAllowed('pc-1', 'fireworks')).toBe(false);
        await allowCloud('pc-1', 'claude', 'Anthropic Claude');
        failNextSave();
        await expect(wipeCloudConsent()).rejects.toThrow('disk full');
        expect(isCloudAllowed('pc-1', 'claude')).toBe(false);
    });

    it('Try again with another model asks nothing for one on the PC, whatever the chat uses', async () => {
        const { client, out } = pc(FIREWORKS);
        await client.retryWith('c', 1, 'Qwen4');
        expect(out).toEqual(['retryWith']);
    });

    it('pausing and permission answers are not held', async () => {
        const { client, out } = pc(FIREWORKS, ACTIVE.cloud);
        await client.updateScheduleStatus('s', 'paused');
        await client.automationAction('a', 'pause');
        expect(out).toEqual(['updateScheduleStatus', 'automationAction']);
    });

    it('an unreadable saved answer is asked again', async () => {
        jest.spyOn(console, 'warn').mockImplementation(() => undefined);
        await AsyncStorage.setItem('gaia:cloud-consent', '{broken');
        const { client } = pc(FIREWORKS);
        const sent = expect(send(client)).rejects.toBeInstanceOf(GaiaConsentDeclinedError);
        await settle();
        expect(asks()).toHaveLength(1);
        await answer(false);
        await sent;
    });
});

const PICTURE = 'What is this?\n\n![IMG 1.jpg](/api/files/uploads/a1.jpg)';
const images = (fields: object, active: object = ACTIVE.local) => ({ ...active, ...fields });
const IMAGES_FIREWORKS = images({ images_remote: true, images_provider: 'fireworks', images_provider_name: 'Fireworks AI' });
const IMAGES_CLAUDE = images({ images_remote: true, images_provider: 'claude', images_provider_name: 'Anthropic Claude' }, ACTIVE.cloud);
const say = async (client: GaiaClient, text: string) => {
    for await (const event of client.sendMessage('c', text)) void event;
};

describe('the model that reads images', () => {
    const TURNS: [string, (c: GaiaClient) => Promise<unknown>][] = [
        ['a message without an image', (c) => say(c, 'hi')],
        ['a message with an image', (c) => say(c, PICTURE)],
        ['an edited question', (c) => c.sendMessage('c', 'hi', { replaceFrom: 3 })[Symbol.asyncIterator]().next()],
        ['a spoken message', (c) => c.sendMessage('c', 'hi', { replyStyle: 'voice' })[Symbol.asyncIterator]().next()],
        ['a queued message sent into a running reply', (c) => c.sendFollowUp('c', 'hi')],
        ['an answer to a question GAIA asked', (c) => c.sendUserInput({ session_id: 'c', request_id: 'r', value: 'v' })],
    ];

    it.each(TURNS)('a chat on the PC asks about the provider that reads its images: %s', async (_what, call) => {
        const { client, out } = pc(LOCAL, IMAGES_FIREWORKS);
        const done = call(client);
        await settle();
        expect(out).toEqual([]);
        expect(asks()).toHaveLength(1);
        expect(asks()[0]).toMatchObject({ about: 'chat', chat: { id: 'c' }, forImages: { answeredHere: true }, place: { where: 'cloud', provider: 'fireworks', name: 'Fireworks AI' } });
        await answer(true);
        await done;
        expect(out).toHaveLength(1);
        expect(useCloudConsentStore.getState().allowed).toEqual({});
    });

    it.each(TURNS)('Cancel sends nothing and remembers nothing: %s', async (_what, call) => {
        const { client, out } = pc(LOCAL, IMAGES_FIREWORKS);
        const done = expect(call(client)).rejects.toBeInstanceOf(GaiaConsentDeclinedError);
        await settle();
        await answer(false);
        await done;
        expect(out).toEqual([]);
        expect(isCloudAllowed('pc-1', 'fireworks')).toBe(false);
    });

    const yesInChat = async (client: GaiaClient, chat = 'c') => {
        const sent = send(client, chat);
        await settle();
        expect(asks()[0]).toMatchObject({ chat: { id: chat }, forImages: { answeredHere: true } });
        await answer(true);
        await sent;
    };
    const asksAgain = async (client: GaiaClient, chat = 'c') => {
        const sent = expect(send(client, chat)).rejects.toBeInstanceOf(GaiaConsentDeclinedError);
        await settle();
        expect(asks()).toHaveLength(1);
        const [ask] = asks();
        await answer(false);
        await sent;
        return ask!;
    };

    it('a yes in one chat still asks in another, and holds when the client is made again', async () => {
        const { client } = pc(LOCAL, IMAGES_FIREWORKS);
        await yesInChat(client);
        const again = pc(LOCAL, IMAGES_FIREWORKS);
        await send(again.client);
        expect(again.out).toEqual(['sendMessage']);
        expect((await asksAgain(again.client, 'other')).chat).toMatchObject({ id: 'other' });
        await yesInChat(again.client, 'other');
    });

    it('two chats asked at once each need their own yes', async () => {
        const { client, out } = pc(LOCAL, IMAGES_FIREWORKS);
        const both = Promise.all([send(client, 'a'), send(client, 'b')]);
        await settle();
        await answer(true);
        expect(out).toHaveLength(1);
        expect(asks()[0]).toMatchObject({ chat: { id: 'b' } });
        await answer(true);
        await both;
        expect(out).toHaveLength(2);
    });

    it('a yes for images is no yes to that provider answering the chat, or running a job or reading a file', async () => {
        const { client, out, state } = pc(LOCAL, IMAGES_FIREWORKS);
        await yesInChat(client);
        state.session = FIREWORKS;
        expect((await asksAgain(client)).forImages).toBeUndefined();
        for (const call of [() => client.createGoal({} as never), () => client.uploadDocument({} as never)]) {
            const refused = expect(call()).rejects.toBeInstanceOf(GaiaConsentDeclinedError);
            await settle();
            expect(asks()).toHaveLength(1);
            await answer(false);
            await refused;
        }
        expect(out).toEqual(['sendMessage']);
    });

    it('a provider already allowed for whole chats is not asked about for images', async () => {
        await allowCloud('pc-1', 'fireworks', 'Fireworks AI');
        const { client, out } = pc(LOCAL, IMAGES_FIREWORKS);
        await say(client, PICTURE);
        await client.createGoal({} as never);
        expect(asks()).toEqual([]);
        expect(out).toEqual(['sendMessage', 'createGoal']);
    });

    it('another provider reading the images is asked about in the same chat', async () => {
        const { client, state } = pc(LOCAL, IMAGES_FIREWORKS);
        await yesInChat(client);
        state.active = { ...IMAGES_CLAUDE, ...ACTIVE.local };
        expect((await asksAgain(client)).place).toMatchObject({ provider: 'claude' });
    });

    it.each([
        ['the PC is forgotten', () => forgetPcConsent('pc-1')],
        ['a provider is set to ask again', () => forgetCloudProvider('pc-1', 'fireworks')],
        ['every answer is wiped', () => wipeCloudConsent()],
        ['the app restarts', async () => resetCloudConsentForTest()],
    ])('a yes in a chat is gone once %s', async (_when, forget) => {
        const { client } = pc(LOCAL, IMAGES_FIREWORKS);
        await yesInChat(client);
        await forget();
        await asksAgain(client);
    });

    it("forgetting one PC keeps another PC's yes", async () => {
        const { client, out } = pc(LOCAL, IMAGES_FIREWORKS);
        await yesInChat(client);
        await forgetPcConsent('pc-2');
        await send(client);
        expect(out).toHaveLength(2);
    });

    it('several providers with no single name are asked about at every message', async () => {
        const { client } = pc(LOCAL, images({ images_remote: true, images_provider: null }));
        await yesInChat(client);
        await asksAgain(client);
    });

    it('one yes covers every later message of the chat, with an image or without', async () => {
        const { client, out } = pc(LOCAL, IMAGES_FIREWORKS);
        const first = say(client, 'hi');
        await settle();
        await answer(true);
        await first;
        await say(client, PICTURE);
        await client.sendFollowUp('c', 'and this');
        expect(asks()).toEqual([]);
        expect(out).toHaveLength(3);
    });

    it('two clouds need a yes each, and one yes never covers the other', async () => {
        const { client, out } = pc(FIREWORKS, IMAGES_CLAUDE);
        const sent = say(client, 'hi');
        await settle();
        expect(asks()).toHaveLength(1);
        expect(asks()[0]).toMatchObject({ place: { provider: 'fireworks' } });
        expect(asks()[0]!.forImages).toBeUndefined();
        await answer(true);
        expect(out).toEqual([]);
        expect(asks()).toHaveLength(1);
        expect(asks()[0]).toMatchObject({ forImages: { answeredHere: false }, place: { provider: 'claude' } });
        await answer(true);
        await sent;
        expect(out).toEqual(['sendMessage']);
        expect([isCloudAllowed('pc-1', 'fireworks'), isCloudAllowed('pc-1', 'claude')]).toEqual([true, false]);
    });

    it('a no to the second cloud sends nothing', async () => {
        const { client, out } = pc(FIREWORKS, IMAGES_CLAUDE);
        const sent = expect(say(client, 'hi')).rejects.toBeInstanceOf(GaiaConsentDeclinedError);
        await settle();
        await answer(true);
        await answer(false);
        await sent;
        expect(out).toEqual([]);
        expect([isCloudAllowed('pc-1', 'fireworks'), isCloudAllowed('pc-1', 'claude')]).toEqual([true, false]);
    });

    it("a yes that can't be remembered still holds while the second question is asked", async () => {
        const { client, out } = pc(UNKNOWN, IMAGES_CLAUDE);
        const sent = say(client, 'hi');
        await settle();
        await answer(true);
        expect(asks()[0]).toMatchObject({ place: { provider: 'claude' } });
        await answer(true);
        await sent;
        expect(out).toEqual(['sendMessage']);
    });

    it('one provider for both is one question, about the chat', async () => {
        const { client, out } = pc(FIREWORKS, IMAGES_FIREWORKS);
        const sent = say(client, PICTURE);
        await settle();
        expect(asks()[0]!.forImages).toBeUndefined();
        await answer(true);
        await sent;
        expect(out).toEqual(['sendMessage']);
    });

    const CANT_TELL: [string, Partial<GaiaClient>, object][] = [
        ["the PC can't tell", {}, images({ images_remote: null })],
        ['an older PC says nothing', {}, ACTIVE.local],
        ['the active model is another cloud model', {}, images({ images_remote: null }, ACTIVE.cloud)],
        ['the active model cannot be read', { getActiveModel: () => Promise.reject(new GaiaApiError(503, 'busy')) }, ACTIVE.local],
    ];

    it.each(CANT_TELL)('without an image, a chat on the PC goes straight out when %s', async (_why, extra, active) => {
        jest.spyOn(console, 'warn').mockImplementation(() => undefined);
        const { client, out } = pc(LOCAL, active, 'pc-1', extra);
        await say(client, 'hi');
        await client.sendFollowUp('c', 'hi');
        expect(asks()).toEqual([]);
        expect(out).toEqual(['sendMessage', 'sendFollowUp']);
    });

    it.each(CANT_TELL)('with an image, it asks each time when %s', async (_why, extra, active) => {
        jest.spyOn(console, 'warn').mockImplementation(() => undefined);
        const { client, out } = pc(LOCAL, active, 'pc-1', extra);
        for (const call of [() => say(client, PICTURE), () => client.sendFollowUp('c', PICTURE)]) {
            const before = out.length;
            const sent = call();
            await settle();
            expect(out).toHaveLength(before);
            expect(asks()[0]).toMatchObject({ forImages: { answeredHere: true }, place: { where: 'unknown' } });
            await answer(true);
            await sent;
            expect(out).toHaveLength(before + 1);
        }
    });

    it.each([
        ['a photo the phone could not type', '[IMG.HEIC](/api/files/uploads/a1.heic)', 'images'],
        ['an image above more words', '![a](/api/files/uploads/a1)\nand then', 'images'],
        ['a document and an image', '[report.pdf](/api/files/uploads/a1.pdf)\n![a](/api/files/uploads/a2.png)', 'images'],
        ['a PDF', '[report.pdf](/api/files/uploads/a1.pdf)', 'files'],
        ['a PowerPoint file', '[a](/api/files/uploads/a1.PPTX)', 'files'],
        ['a Word file', '[a](/api/files/uploads/a1.docx)', null],
        ['an Excel file', '[a](/api/files/uploads/a1.xlsx)', null],
        ['plain text', '[a](/api/files/uploads/a1.txt)', null],
        ['code', '[a](/api/files/uploads/a1.py)', null],
        ['a CSV', '[a](/api/files/uploads/a1.csv)', null],
        ['a link the person typed', '![a](https://example.com/a.png)', null],
    ])("when the PC can't tell, asks only for what an image could be in: %s", async (_what, text, carried) => {
        const { client, out } = pc(LOCAL, ACTIVE.local);
        const sent = say(client, text);
        await settle();
        expect(asks()).toHaveLength(carried ? 1 : 0);
        if (carried) {
            expect(out).toEqual([]);
            expect(asks()[0]!.forImages).toEqual({ answeredHere: true, onlyFiles: carried === 'files' });
            await answer(true);
        }
        await sent;
        expect(out).toEqual(['sendMessage']);
    });

    const NPU = { ...IMAGES_LOCAL, model: 'gemma4-it-e4b-FLM' };

    it.each([
        ['another model', NPU, 'Qwen4', true],
        ['another model, with the NPU id in lowercase', { ...NPU, model: 'gemma4-it-e4b-flm' }, 'Qwen4', true],
        ['a model the PC did not name', NPU, null, true],
        ['that same NPU model', NPU, NPU.model, false],
        ['another model, when the active one is not on the NPU', IMAGES_LOCAL, 'Gemma-4-E4B-it-GGUF', false],
    ])('"images are read on this PC" from the active model, for a chat on %s', async (_what, active, effective_model, asked) => {
        const { client, out } = pc({ ...LOCAL, effective_model }, active);
        await say(client, 'hi');
        await client.createGoal({} as never);
        expect(asks()).toEqual([]);
        for (const text of [PICTURE, '[report.pdf](/api/files/uploads/a1.pdf)']) {
            const before = out.length;
            const sent = say(client, text);
            await settle();
            expect(asks()).toHaveLength(asked ? 1 : 0);
            if (asked) {
                expect(out).toHaveLength(before);
                expect(asks()[0]).toMatchObject({ forImages: { answeredHere: true }, place: { where: 'unknown' } });
                await answer(true);
            }
            await sent;
            expect(out).toHaveLength(before + 1);
        }
    });

    it.each([
        ["the PC can't tell", images({ images_remote: null })],
        ['several providers share the images', images({ images_remote: true, images_provider: null })],
    ])('two image messages at once get a question each, and a no to one keeps only that one, when %s', async (_why, active) => {
        const { client, out } = pc(LOCAL, active);
        const first = expect(say(client, PICTURE)).rejects.toBeInstanceOf(GaiaConsentDeclinedError);
        const second = say(client, PICTURE);
        await settle();
        expect(asks()).toHaveLength(1);
        const { key } = asks()[0]!;
        await answer(false);
        await first;
        expect(out).toEqual([]);
        expect(asks()).toHaveLength(1);
        expect(asks()[0]!.key).not.toBe(key);
        await answer(true);
        await second;
        expect(out).toEqual(['sendMessage']);
    });

    it('a yes to one of two image messages never sends the other', async () => {
        const { client, out } = pc(LOCAL, images({ images_remote: null }));
        const first = say(client, PICTURE);
        const second = expect(say(client, PICTURE)).rejects.toBeInstanceOf(GaiaConsentDeclinedError);
        await settle();
        await answer(true);
        await first;
        expect(out).toEqual(['sendMessage']);
        expect(asks()).toHaveLength(1);
        await answer(false);
        await second;
        expect(out).toEqual(['sendMessage']);
    });

    it('asks again when another provider reads the images by the time of the yes', async () => {
        const { client, out, state } = pc(LOCAL, IMAGES_FIREWORKS);
        const sent = expect(say(client, PICTURE)).rejects.toBeInstanceOf(GaiaConsentDeclinedError);
        await settle();
        state.active = { ...IMAGES_CLAUDE, ...ACTIVE.local };
        await answer(true);
        expect(out).toEqual([]);
        expect(asks()[0]).toMatchObject({ forImages: { answeredHere: true }, place: { provider: 'claude' } });
        await answer(false);
        await sent;
        expect(out).toEqual([]);
    });

    it('a yes given after the app moved to another PC sends nothing', async () => {
        const { client, out } = pc(LOCAL, IMAGES_FIREWORKS);
        const sent = expect(say(client, PICTURE)).rejects.toBeInstanceOf(GaiaConsentDeclinedError);
        await settle();
        useConnectionStore.setState({ connection: { baseUrl: 'https://other', pcId: 'pc-2' } });
        await answer(true);
        await sent;
        expect(out).toEqual([]);
        expect(asks()).toEqual([]);
        expect(useCloudConsentStore.getState().imageReaders['pc-2']).toBeUndefined();
    });

    describe('when the active model stops answering', () => {
        /** The PC's answer, or null to leave the read hanging until it is given up. */
        const stalling = (first: object | null) => {
            const now: { active: object | null } = { active: first };
            const reads = jest.fn((o?: { signal?: AbortSignal }) =>
                now.active ? Promise.resolve(now.active) : new Promise((_, reject) => o?.signal?.addEventListener('abort', () => reject(new Error('aborted')))),
            );
            return { ...pc(LOCAL, ACTIVE.local, 'pc-1', { getActiveModel: reads } as never), now, reads };
        };
        const pass = (ms: number) => jest.advanceTimersByTimeAsync(ms);
        const reply = (go: boolean) => {
            answerConsent(asks()[0]!.key, go);
            return pass(0);
        };

        beforeEach(() => {
            jest.useFakeTimers();
            jest.spyOn(console, 'warn').mockImplementation(() => undefined);
        });
        afterEach(() => jest.useRealTimers());

        it.each([
            ['nothing was read before', null],
            ['the last answer was on the PC', IMAGES_LOCAL],
            ["the last answer was that it can't tell", images({ images_remote: null })],
        ])('a text message goes out after 5 seconds when %s', async (_when, before) => {
            const { client, out, now } = stalling(before);
            if (before) await client.getActiveModel();
            now.active = null;
            const sent = say(client, 'hi');
            await pass(IMAGE_READER_TIMEOUT_MS - 1);
            expect(out).toEqual([]);
            await pass(1);
            await sent;
            expect(IMAGE_READER_TIMEOUT_MS).toBe(5000);
            expect(asks()).toEqual([]);
            expect(out).toEqual(['sendMessage']);
        });

        it('a text message is asked about when the PC last named a cloud, and a yes covers the chat', async () => {
            const { client, out, now } = stalling(IMAGES_FIREWORKS);
            await client.getActiveModel();
            now.active = null;
            const sent = say(client, 'hi');
            await pass(IMAGE_READER_TIMEOUT_MS);
            expect(out).toEqual([]);
            expect(asks()[0]).toMatchObject({ forImages: { answeredHere: true }, place: { provider: 'fireworks' } });
            await reply(true);
            await pass(IMAGE_READER_RETRY_MS);
            await sent;
            expect(out).toEqual(['sendMessage']);
        });

        it('an image is asked about even when the last answer was on the PC, and a yes waits no second 5 seconds', async () => {
            const { client, out, now, reads } = stalling(IMAGES_LOCAL);
            await client.getActiveModel();
            now.active = null;
            const sent = say(client, PICTURE);
            await pass(IMAGE_READER_TIMEOUT_MS);
            expect(asks()[0]).toMatchObject({ place: { where: 'unknown' } });
            await reply(true);
            expect(IMAGE_READER_RETRY_MS).toBeLessThanOrEqual(1000);
            await pass(IMAGE_READER_RETRY_MS);
            await sent;
            expect(out).toEqual(['sendMessage']);
            expect(reads).toHaveBeenCalledTimes(3);
        });

        it('a cloud named by the time of the yes is still asked about', async () => {
            const { client, out, now } = stalling(null);
            const sent = expect(say(client, PICTURE)).rejects.toBeInstanceOf(GaiaConsentDeclinedError);
            await pass(IMAGE_READER_TIMEOUT_MS);
            now.active = IMAGES_FIREWORKS;
            await reply(true);
            expect(asks()[0]).toMatchObject({ place: { provider: 'fireworks' } });
            await reply(false);
            await sent;
            expect(out).toEqual([]);
        });

        it.each([
            ['forgotten', () => forgetPcConsent('pc-1')],
            ['wiped with every answer', () => wipeCloudConsent()],
        ])('what the PC last named is %s', async (_how, forget) => {
            const { client, out, now } = stalling(IMAGES_FIREWORKS);
            await client.getActiveModel();
            await forget();
            now.active = null;
            const sent = say(client, 'hi');
            await pass(IMAGE_READER_TIMEOUT_MS);
            await sent;
            expect(out).toEqual(['sendMessage']);
        });
    });

    it.each(JOB_CALLS)('%s on the PC asks about the provider that reads its images', async (name, call) => {
        const { client, out } = pc(LOCAL, IMAGES_FIREWORKS);
        const done = call(client);
        await settle();
        expect(out).toEqual([]);
        expect(asks()[0]).toMatchObject({ about: 'job', forImages: { answeredHere: true }, place: { provider: 'fireworks' } });
        await answer(true);
        await done;
        expect(out).toEqual([name]);
        expect(useCloudConsentStore.getState().allowed).toEqual({});
        const next = expect(call(client)).rejects.toBeInstanceOf(GaiaConsentDeclinedError);
        await settle();
        expect(asks()).toHaveLength(1);
        await answer(false);
        await next;
        expect(out).toEqual([name]);
    });

    it.each([
        ['says its runs use only the picked image model', true, 'goal'],
        ['says they do not', false, undefined],
        ['is older and says nothing', undefined, undefined],
    ])('a job on a PC that %s', async (_what, unattended_images_picked_only, imagesPickedOnly) => {
        const { client } = pc(LOCAL, { ...IMAGES_FIREWORKS, unattended_images_picked_only } as never);
        const done = client.createGoal({} as never);
        await settle();
        expect(asks()[0]!.imagesPickedOnly).toBe(imagesPickedOnly);
        await answer(true);
        await done;
    });

    it.each([
        ['createSchedule', 'schedule', (c: GaiaClient) => c.createSchedule({} as never)],
        ['editSchedule', 'schedule', (c: GaiaClient) => c.editSchedule('daily', {} as never)],
        ['runSchedule', 'schedule', (c: GaiaClient) => c.runSchedule('daily')],
        ['updateScheduleStatus', 'schedule', (c: GaiaClient) => c.updateScheduleStatus('daily', 'active')],
        ['automationAction', 'automation', (c: GaiaClient) => c.automationAction('a1', 'resume')],
        ['createGoal', 'goal', (c: GaiaClient) => c.createGoal({} as never)],
        ['approveGoal', 'goal', (c: GaiaClient) => c.approveGoal('g1')],
        ['retryGoal', 'goal', (c: GaiaClient) => c.retryGoal('g1')],
    ])('%s asks about the %s it starts', async (_what, kind, start) => {
        const { client } = pc(LOCAL, { ...IMAGES_FIREWORKS, unattended_images_picked_only: true } as never);
        const refused = expect(start(client)).rejects.toBeInstanceOf(GaiaConsentDeclinedError);
        await settle();
        expect(asks()[0]!.imagesPickedOnly).toBe(kind);
        await answer(false);
        await refused;
    });

    it('a chat on such a PC is asked about as before', async () => {
        const { client } = pc(LOCAL, { ...IMAGES_FIREWORKS, unattended_images_picked_only: true } as never);
        const sent = say(client, 'hi');
        await settle();
        expect(asks()[0]).toMatchObject({ about: 'chat', forImages: { answeredHere: true } });
        expect(asks()[0]).not.toHaveProperty('imagesPickedOnly');
        await answer(true);
        await sent;
    });

    it('a job goes straight out when only who reads images is unknown', async () => {
        const { client, out } = pc(LOCAL, images({ images_remote: null }));
        await client.createGoal({} as never);
        expect(asks()).toEqual([]);
        expect(out).toEqual(['createGoal']);
    });

    it('reads the chat and the active model at the same time', async () => {
        const started: string[] = [];
        const never = (name: string) => () => {
            started.push(name);
            return new Promise<never>(() => undefined);
        };
        const { client } = pc(LOCAL, ACTIVE.local, 'pc-1', { getSession: never('chat'), getActiveModel: never('active') });
        void say(client, 'hi').catch(() => undefined);
        await settle();
        expect(started.sort()).toEqual(['active', 'chat']);
    });

    it('a send abandoned while the active model is read never goes', async () => {
        const getActiveModel = (o?: { signal?: AbortSignal }) => new Promise<never>((_, reject) => o?.signal?.addEventListener('abort', () => reject(new Error('aborted'))));
        const { client, out } = pc(LOCAL, ACTIVE.local, 'pc-1', { getActiveModel });
        const view = new AbortController();
        const sent = expect(send(client, 'c', view.signal)).rejects.toBeInstanceOf(GaiaConsentDeclinedError);
        await settle();
        view.abort();
        await sent;
        expect(out).toEqual([]);
    });

    it.each(CHAT_CALLS.filter(([name]) => name === 'compactChat' || name === 'retryWith'))('%s opens no images, so it asks nothing about them', async (name) => {
        const { client, out } = pc(LOCAL, IMAGES_FIREWORKS);
        await (name === 'retryWith' ? client.retryWith('c', 1, 'Qwen4') : client.compactChat('c', 8192));
        expect(asks()).toEqual([]);
        expect(out).toEqual([name]);
    });
});

describe('adding files', () => {
    const NPU = { ...IMAGES_LOCAL, model: 'gemma4-it-e4b-FLM' };
    const ADDS: [string, (c: GaiaClient, forChat?: string) => Promise<unknown>][] = [
        ['uploadDocument', (c, forChat) => c.uploadDocument({} as never, { forChat })],
        ['uploadDocumentByPath', (c, forChat) => c.uploadDocumentByPath('/a.pdf', 'c', { forChat })],
        ['indexFolder', (c, forChat) => c.indexFolder('/a', false, 'c', { forChat })],
    ];

    it.each(ADDS)('%s for a chat on another model than the active NPU model asks', async (name, add) => {
        const { client, out } = pc(LOCAL, NPU);
        const adding = add(client, 'c');
        await settle();
        expect(out).toEqual([]);
        expect(asks()[0]).toMatchObject({ about: 'file', place: { where: 'unknown' } });
        await answer(true);
        await adding;
        expect(out).toEqual([name]);
    });

    it.each(ADDS)('%s goes straight out beside an active NPU model from the Documents page, for a chat on that model, or when its model is not known', async (_name, add) => {
        jest.spyOn(console, 'warn').mockImplementation(() => undefined);
        const { client, out, state } = pc(LOCAL, NPU);
        await add(client);
        state.session = { ...LOCAL, effective_model: NPU.model };
        await add(client, 'c');
        state.session = { ...LOCAL, effective_model: null };
        await add(client, 'c');
        const unread = pc(LOCAL, NPU, 'pc-1', { getSession: () => Promise.reject(new GaiaApiError(503, 'busy')) });
        await add(unread.client, 'c');
        expect(asks()).toEqual([]);
        expect([...out, ...unread.out]).toHaveLength(4);
    });

    it.each([
        ['an older PC says nothing about images', ACTIVE.local],
        ["the PC can't tell", { ...ACTIVE.local, images_remote: null }],
        ['the PC does not know its own model either', ACTIVE.unknown],
    ])('asks when %s, even with a model on the PC', async (_why, active) => {
        const { client, out } = pc(LOCAL, active);
        const adding = client.uploadDocument({} as never);
        await settle();
        expect(out).toEqual([]);
        expect(asks()[0]).toMatchObject({ about: 'file', place: { where: 'unknown' } });
        await answer(true);
        await adding;
        expect(out).toEqual(['uploadDocument']);
    });

    it("a yes for a can't-tell file covers its batch only, and the next chat message is still asked about", async () => {
        const { client, out } = pc(UNKNOWN, ACTIVE.unknown);
        const batch = {};
        const first = client.uploadDocument({} as never, { batch });
        await settle();
        await answer(true);
        await first;
        await client.uploadDocument({} as never, { batch });
        await client.indexFolder('/a', false, 'c', { batch });
        expect(out).toHaveLength(3);
        const calls = [client.uploadDocument({} as never, { batch: {} }), client.reindexDocument('d'), send(client), client.createGoal({} as never)];
        const refused = calls.map((call) => expect(call).rejects.toBeInstanceOf(GaiaConsentDeclinedError));
        await settle();
        const asked: string[] = [];
        while (asks().length > 0) {
            expect(asks()).toHaveLength(1);
            asked.push(asks()[0]!.about);
            await answer(false);
        }
        expect(asked.sort()).toEqual(['chat', 'file', 'file', 'job']);
        await Promise.all(refused);
        expect(out).toHaveLength(3);
    });

    it('one Cancel covers the rest of the batch, and none of it goes out', async () => {
        const { client, out } = pc(LOCAL, ACTIVE.cloud);
        const batch = {};
        const first = expect(client.uploadDocumentByPath('/a', 'c', { batch })).rejects.toMatchObject({ messageKey: 'mobileApp.cloudConsent.fileStopped' });
        await settle();
        await answer(false);
        await first;
        await expect(client.uploadDocumentByPath('/b', 'c', { batch })).rejects.toBeInstanceOf(GaiaConsentDeclinedError);
        expect(asks()).toEqual([]);
        expect(out).toEqual([]);
    });

    describe('to a named provider, which asks about library files on their own', () => {
        const yes = async (client: GaiaClient, files = 1) => {
            const adding = client.uploadDocument({} as never, { batch: { files } });
            await settle();
            expect(asks()[0]).toMatchObject({ about: 'file', place: { provider: 'fireworks' } });
            await answer(true);
            await adding;
        };
        /** Asks, and on Cancel nothing more goes out. */
        const asksFor = async (call: () => Promise<unknown>, about: object) => {
            const refused = expect(call()).rejects.toBeInstanceOf(GaiaConsentDeclinedError);
            await settle();
            expect(asks()).toHaveLength(1);
            expect(asks()[0]).toMatchObject(about);
            await answer(false);
            await refused;
        };

        it.each([
            ['the first chat message', (c: GaiaClient) => send(c), { about: 'chat' }],
            ['a schedule', (c: GaiaClient) => c.createSchedule({} as never), { about: 'job' }],
            ['a goal', (c: GaiaClient) => c.createGoal({} as never), { about: 'job' }],
        ])('a yes for files is no yes for %s', async (_what, call, about) => {
            const { client, out } = pc(FIREWORKS, ACTIVE.cloud);
            await yes(client);
            await asksFor(() => call(client), about);
            expect(out).toEqual(['uploadDocument']);
        });

        it('a yes for files is no yes for an image in a chat', async () => {
            const { client, out, state } = pc(FIREWORKS, ACTIVE.cloud);
            await yes(client);
            state.session = LOCAL;
            state.active = IMAGES_FIREWORKS;
            await asksFor(async () => {
                const turn = client.sendMessage('c', 'see ![a](/api/files/uploads/a.png)')[Symbol.asyncIterator]();
                while (!(await turn.next()).done);
            }, { about: 'chat', forImages: { answeredHere: true } });
            expect(out).toEqual(['uploadDocument']);
        });

        it('a message carries no yes from the library to the PC', async () => {
            const sent: unknown[] = [];
            const { client, state } = pc(FIREWORKS, ACTIVE.cloud, 'pc-1', {
                async *sendMessage(_chat, _text, options): AsyncGenerator<StreamEvent> {
                    sent.push(options?.imagesAllowed);
                    yield { type: 'done' } as StreamEvent;
                },
            });
            await yes(client);
            state.session = LOCAL;
            state.active = { ...IMAGES_LOCAL, takes_images_allowed: true } as never;
            await send(client);
            expect(sent).toEqual([[]]);
        });

        it('nothing of the yes is saved, so none of it is there after a restart', async () => {
            const { client } = pc(FIREWORKS, ACTIVE.cloud);
            await yes(client);
            expect(isCloudAllowed('pc-1', 'fireworks')).toBe(false);
            expect(await AsyncStorage.getItem('gaia:cloud-consent')).toBeNull();
            resetCloudConsentForTest();
            await asksFor(() => pc(FIREWORKS, ACTIVE.cloud).client.uploadDocument({} as never), { about: 'file' });
        });

        it('several files of one add ask once, and the next add asks again', async () => {
            const { client, out } = pc(FIREWORKS, ACTIVE.cloud);
            const batch = { files: 3 };
            const first = client.uploadDocument({} as never, { batch });
            await settle();
            await answer(true);
            await first;
            await client.uploadDocument({} as never, { batch });
            await client.uploadDocument({} as never, { batch });
            expect(asks()).toEqual([]);
            expect(out).toHaveLength(3);
            await asksFor(() => client.uploadDocument({} as never, { batch: { files: 1 } }), { about: 'file' });
            expect(out).toHaveLength(3);
        });

        it.each([
            ['reindexDocument', (c: GaiaClient) => c.reindexDocument('d')],
            ['uploadDocumentByPath', (c: GaiaClient) => c.uploadDocumentByPath('/a.pdf', 'c', { batch: {} })],
            ['indexFolder', (c: GaiaClient) => c.indexFolder('/a', false, 'c')],
        ])('%s after a yes for other files asks, and Cancel sends nothing', async (_name, call) => {
            const { client, out } = pc(FIREWORKS, ACTIVE.cloud);
            await yes(client);
            await asksFor(() => call(client), { about: 'file' });
            expect(out).toEqual(['uploadDocument']);
        });

        it('two adds started together are two questions', async () => {
            const { client, out } = pc(FIREWORKS, ACTIVE.cloud);
            const both = Promise.all([client.uploadDocument({} as never, { batch: { files: 1 } }), client.uploadDocument({} as never, { batch: { files: 1 } })]);
            await settle();
            expect(asks()).toHaveLength(1);
            await answer(true);
            expect(out).toHaveLength(1);
            expect(asks()).toHaveLength(1);
            await answer(true);
            await both;
            expect(out).toHaveLength(2);
        });

        it('one add asks again when another provider reads its next file', async () => {
            const { client, out, state } = pc(FIREWORKS, ACTIVE.cloud);
            const batch = { files: 2 };
            const first = client.uploadDocument({} as never, { batch });
            await settle();
            await answer(true);
            await first;
            state.active = { ...ACTIVE.cloud, provider: 'claude', model: 'claude-x', provider_name: 'Anthropic Claude' } as never;
            await asksFor(() => client.uploadDocument({} as never, { batch }), { place: { provider: 'claude' } });
            expect(out).toEqual(['uploadDocument']);
        });

        it.each([
            ['a folder the PC lists', async () => ({ entries: [] }), 'folder'],
            ['a path that is no folder', async () => Promise.reject(new GaiaApiError(404, 'Directory not found')), 'file'],
            ['a path the PC could not look at', async () => Promise.reject(new GaiaApiError(403, 'Access denied')), undefined],
        ] as const)('the question about a typed path says what it is: %s', async (_case, browseFiles, adding) => {
            const { client } = pc(FIREWORKS, ACTIVE.cloud, 'pc-1', { browseFiles } as never);
            await asksFor(() => client.uploadDocumentByPath('/a', 'c', { batch: { subfolders: true } }), { adding, byPath: true, subfolders: true });
        });

        it('a folder indexed with its subfolders says so, and picked files are on no path', async () => {
            const { client } = pc(FIREWORKS, ACTIVE.cloud);
            await asksFor(() => client.indexFolder('/a', true, 'c'), { adding: 'folder', byPath: true, subfolders: true });
            const picked = client.uploadDocument({} as never, { batch: { files: 2 } });
            await settle();
            expect(asks()[0]!.adding).toBe('files');
            expect(asks()[0]!.byPath).toBeUndefined();
            await answer(true);
            await picked;
        });

        it('a provider already allowed for chats is not asked about for files', async () => {
            await allowCloud('pc-1', 'fireworks', 'Fireworks AI');
            const { client, out } = pc(FIREWORKS, ACTIVE.cloud);
            await client.uploadDocument({} as never);
            await client.reindexDocument('d');
            expect(asks()).toEqual([]);
            expect(out).toEqual(['uploadDocument', 'reindexDocument']);
        });
    });
});

describe('what the question says is being added', () => {
    it.each([
        ['a folder the PC lists', async () => ({ entries: [] }), 'folder'],
        ['a path that is no folder', async () => Promise.reject(new GaiaApiError(404, 'Directory not found')), 'file'],
        ['a path the PC could not look at', async () => Promise.reject(new GaiaApiError(403, 'Access denied')), undefined],
    ] as const)('a typed path: %s', async (_case, browseFiles, adding) => {
        const { client, out } = pc(LOCAL, ACTIVE.local, 'pc-1', { browseFiles } as never);
        const done = expect(client.uploadDocumentByPath('/a', 'c', { batch: {} })).rejects.toBeInstanceOf(GaiaConsentDeclinedError);
        await settle();
        expect(asks()[0]!.adding).toBe(adding);
        await answer(false);
        await done;
        expect(out).toEqual([]);
    });

    it('a re-read is one file', async () => {
        const { client } = pc();
        const done = expect(client.reindexDocument('d')).rejects.toBeInstanceOf(GaiaConsentDeclinedError);
        await settle();
        expect(asks()[0]!.adding).toBe('file');
        await answer(false);
        await done;
    });
});

describe('what the PC reports', () => {
    const active = (fields: object) => ({ ...ACTIVE.local, ...fields }) as never;

    it('`remote: false` alone never means the model is on the PC', () => {
        expect(placeOfActive(active({ inference_remote: null }))).toEqual({ where: 'unknown' });
        expect(placeOfActive(active({ inference_remote: undefined }))).toEqual({ where: 'unknown' });
        expect(placeOfActive(active({ inference_remote: true }))).toMatchObject({ where: 'cloud' });
        expect(placeOfActive(active({}))).toEqual({ where: 'local' });
    });

    it("names the PC's own provider, and none when several clouds share the work", () => {
        const named = active({ model: 'other.m', inference_remote: true, inference_provider: 'studio', inference_provider_name: 'Studio server', inference_provider_network: 'local_network' });
        expect(placeOfActive(named)).toMatchObject({ provider: 'studio', name: 'Studio server', network: 'local_network' });
        expect(placeOfActive(active({ model: 'other.m', inference_remote: true, inference_provider: null, inference_provider_name: null }))).toMatchObject({ provider: null, name: null });
    });

    it('reads images where images_* says, not where the chat runs', () => {
        expect(placeOfImages(active({ images_remote: true, images_provider: 'claude', images_provider_name: 'Anthropic Claude' }))).toMatchObject({ provider: 'claude', name: 'Anthropic Claude' });
        expect(placeOfImages({ ...ACTIVE.cloud, images_remote: false } as never)).toEqual({ where: 'local' });
        expect(placeOfImages({ ...ACTIVE.cloud, images_remote: null } as never)).toMatchObject({ provider: 'fireworks' });
        expect(placeOfImages(active({}))).toEqual({ where: 'unknown' });
    });

    it.each([['local_network', 'internet'], ['local_network', null], ['this_pc', 'local_network'], [null, 'internet']])('a yes to an added server at %s asks again once it is at %s', async (from, to) => {
        const studio = (network: string | null) => ({ inference_remote: true, inference_provider: 'studio', inference_provider_name: 'Studio server', inference_provider_network: network });
        expect(placeOfChat(studio(from) as never)).toMatchObject({ network: from });
        const { client, out, state } = pc(studio(from));
        const first = send(client);
        await settle();
        await answer(true);
        await first;
        await send(client);
        expect(out).toHaveLength(2);
        state.session = studio(to) as never;
        const moved = expect(send(client)).rejects.toBeInstanceOf(GaiaConsentDeclinedError);
        await settle();
        expect(asks()).toHaveLength(1);
        await answer(false);
        await moved;
    });
});

/** Client calls that aren't plain reads and may go out unasked, by why. A new call goes behind the guard or here. */
const UNASKED: Record<string, string> = {
    "It changes a setting, a choice or a record on the PC; no model reads anything":
        'createSession setSessionPinned deleteSession markSessionRead updateSettings setNetworkPolicy setChatRetention updateUndoSettings markWhatsNewShown setContextCap setContextChoice setThinkingChoice clearUsage setSpendingLimit allowSpendingThisMonth selectModel selectRunMode updateRunMode resetRunMode updateHarness postHarnessNotice setDefaultPermissionMode revokeGrants removeSavedGrants setPermissionMode chooseRetry updateSession toggleSessionPrivate detachDocument saveArtifact addEnvironmentFolder removeEnvironmentFolder setInternet deleteMessage deleteMessagesFrom updateImageSettings updateSpeechSettings updateVoiceSettings updateMemorySettings setMemoryEmbedder deleteSchedule deleteAutomation deleteDocument resetGoalStore rejectGoal cancelGoal deleteGoal deleteMemoryKnowledge clearAllMemory dismissDownloadFailure',
    'It undoes or publishes file changes with the text it is given':
        'undoTurn undoAllChanges commitChanges createPullRequest',
    "It stops or answers work already running; what that work sends was settled when it started":
        'cancelChat confirmTool cancelDocumentIndexing cancelSetup',
    'It only stores the file or links it to the chat; the message that has it read is guarded':
        'uploadFile attachDocument',
    "The PC does it with a model of its own, or refuses when only a cloud model is there":
        'streamMemoryInference speak addMemoryKnowledge updateMemoryKnowledge commitMemoryDiscovery commitMemoryInference rebuildEmbeddings reinitializeMemory requestWarmUp',
    'The PC works it out without a model':
        'parseSchedule rebuildMemoryFts refreshSystemContext streamMemoryDiscovery getFileStatus createSetupReport previewSkillLink addSkillsFromLink installAgent removeSkill sendTestPush',
    'It installs, loads or sets up models, or a provider and its key':
        'startAgentDownload checkCustomModel addCustomModel removeCustomModel downloadVoiceModel downloadModel loadModel restartLocalModel applyGpuMemory revertGpuMemory recordGpuMemoryPending dismissGpuMemoryPending downloadSetupModel removeSetupModel getSetupStatus checkSetup setModelServerBackend setExperimentalBackends setLemonadeTarget connectProvider addProvider removeProvider forgetProviderKey retryKeyStore fixSetupNpuMemlock recheckSetupNpu chooseSetupChatModel chooseSetupVisionModel chooseSetupModelsFolder skipSetupModel startSetup',
    'It connects an account or a messaging app':
        'connectDiscord startDiscord stopDiscord restartDiscord forgetDiscordAlways pairDiscord disconnectDiscord grantConnectorAgent revokeConnectorAgentGrant activateConnectorAgent deactivateConnectorAgent startConnectorDeviceSignIn startConnectorBrowserSignIn completeConnectorBrowserSignIn cancelConnectorFlow configureConnector testConnector disableConnector enableConnector disconnectConnector disconnectConnectorAccount setDefaultConnectorAccount watchConnectorSignIn',
    'It only follows a reply already running': 'attachToRun',
};

/** The client's methods whose code does anything but a plain read. */
function callsThatAreNotReads(): string[] {
    const file = ts.createSourceFile('http.ts', readFileSync(join(__dirname, '../../api/http.ts'), 'utf8'), ts.ScriptTarget.Latest, true);
    const make = file.statements.find((s): s is ts.FunctionDeclaration => ts.isFunctionDeclaration(s) && s.name?.text === 'createHttpClient')!;
    const made = make.body!.statements.filter(ts.isReturnStatement).at(-1)!.expression as ts.ObjectLiteralExpression;
    return made.properties.flatMap((p) => {
        const code = p.getText(file);
        const plainRead = ts.isMethodDeclaration(p) && /\b(getJson|readBytes)\b|request\('GET'/.test(code) && !/\b(post|put|patch|delete|setup)Json\b|streamTurn|'(POST|PUT|PATCH|DELETE)'/.test(code);
        return plainRead ? [] : [p.name?.getText(file) ?? code.slice(0, 40)];
    });
}

it('every client call that is not a plain read is guarded, or exempt for a stated reason', () => {
    const exempt = Object.values(UNASKED).flatMap((names) => names.split(' '));
    expect(new Set(exempt).size).toBe(exempt.length);
    expect(callsThatAreNotReads().sort()).toEqual([...GUARDED, 'sendMessage', ...exempt].sort());
});

it("the app makes its PC client in one place, behind the guard", () => {
    const root = join(__dirname, '../..');
    const made = readdirSync(root, { recursive: true, encoding: 'utf8' })
        .filter((f) => /\.tsx?$/.test(f) && !/\.test\.|^api\//.test(f))
        .filter((f) => /createHttpClient\(/.test(readFileSync(join(root, f), 'utf8')));
    expect(made).toEqual(['app/_layout.tsx']);
    expect(readFileSync(join(root, made[0]!), 'utf8')).toContain('withCloudConsent(createHttpClient(');
});

describe('the reader a file is added for', () => {
    const CLOUD_IMAGES = (provider: string, name: string, network: string | null = null) => ({ ...ACTIVE.local, images_remote: true, images_provider: provider, images_provider_name: name, images_provider_network: network });
    const FW = { ...CLOUD_IMAGES('fireworks', 'Fireworks AI'), image_reader: 'fireworks' };
    const AMD = { ...CLOUD_IMAGES('amd', 'AMD'), image_reader: 'amd' };
    const CANT_TELL = { ...ACTIVE.cloud, images_remote: null, image_reader: 'model:studio.vision' };

    /** The options each document call went out with. */
    function adding(active: object) {
        const sent: ({ imageReader?: string } | undefined)[] = [];
        const extra = {
            uploadDocument: async (_f: unknown, o: never) => void sent.push(o),
            uploadDocumentByPath: async (_p: unknown, _c: unknown, o: never) => void sent.push(o),
            indexFolder: async (_p: unknown, _r: unknown, _c: unknown, o: never) => void sent.push(o),
            reindexDocument: async (_d: unknown, o: never) => void sent.push(o),
        } as never;
        return { ...pc(LOCAL, active, 'pc-1', extra), sent };
    }

    it.each(FILE_CALLS)('%s names the provider that was agreed to', async (_name, call) => {
        const { client, sent } = adding(FW);
        const done = call(client);
        await settle();
        expect(sent).toEqual([]);
        await answer(true);
        await done;
        expect(sent).toEqual([expect.objectContaining({ imageReader: 'fireworks' })]);
    });

    it.each(FILE_CALLS)('%s names this PC when nobody had to be asked', async (_name, call) => {
        const { client, sent } = adding({ ...IMAGES_LOCAL, image_reader: 'this_pc' });
        await call(client);
        expect(asks()).toEqual([]);
        expect(sent).toEqual([expect.objectContaining({ imageReader: 'this_pc' })]);
    });

    it.each(FILE_CALLS)('%s names nobody to an older PC', async (_name, call) => {
        const { client, sent } = adding(IMAGES_LOCAL);
        await call(client);
        expect(sent[0]?.imageReader).toBeUndefined();
    });

    it("names the PC's own words for a reader it can't place, and asks as such", async () => {
        const { client, sent } = adding(CANT_TELL);
        const done = client.reindexDocument('d');
        await settle();
        expect(asks()[0]!.place).toEqual({ where: 'unknown' });
        await answer(true);
        await done;
        expect(sent).toEqual([{ imageReader: 'model:studio.vision' }]);
    });

    it("names the person's own server with where it is", async () => {
        const { client, sent } = adding({ ...CLOUD_IMAGES('studio', 'Studio', 'local_network'), image_reader: 'studio@local_network' });
        const done = client.reindexDocument('d');
        await settle();
        await answer(true);
        await done;
        expect(sent).toEqual([{ imageReader: 'studio@local_network' }]);
    });

    it('asks again, and names the new one, when the provider changes behind the question', async () => {
        const { client, sent, state } = adding(FW);
        const done = client.uploadDocument({} as never, { batch: { files: 1 } });
        await settle();
        state.active = AMD;
        await answer(true);
        expect(asks()[0]!.place).toMatchObject({ provider: 'amd' });
        expect(sent).toEqual([]);
        await answer(true);
        await done;
        expect(sent).toEqual([expect.objectContaining({ imageReader: 'amd' })]);
    });

    it('asks for Read again even about a provider allowed before, and sends nothing on Cancel', async () => {
        await allowCloud('pc-1', 'fireworks', 'Fireworks AI');
        const { client, sent } = adding(FW);
        await client.reindexDocument('d');
        expect(sent).toHaveLength(1);

        const again = client.reindexDocument('d', { held: true });
        const refused = expect(again).rejects.toBeInstanceOf(GaiaConsentDeclinedError);
        await settle();
        expect(asks()[0]).toMatchObject({ about: 'file', adding: 'file', place: { provider: 'fireworks' } });
        await answer(false);
        await refused;
        expect(sent).toHaveLength(1);

        const yes = client.reindexDocument('d', { held: true });
        await settle();
        await answer(true);
        await yes;
        expect(sent[1]).toMatchObject({ imageReader: 'fireworks' });
    });

    it('says a changed file is sent again without asking only for an older PC', async () => {
        for (const [active, rereads] of [[FW, false], [CLOUD_IMAGES('fireworks', 'Fireworks AI'), true]] as const) {
            const { client } = adding(active);
            const add = client.indexFolder('/a', false, 'c').catch(() => undefined);
            await settle();
            expect(asks()[0]!.rereads).toBe(rereads);
            await answer(false);
            await add;
        }
    });
});
