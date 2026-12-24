// Copyright(C) 2026 Advanced Micro Devices, Inc. All rights reserved.
// SPDX-License-Identifier: MIT

import { readdirSync, readFileSync } from 'node:fs';
import { join } from 'node:path';

import AsyncStorage from '@react-native-async-storage/async-storage';

import type { GaiaClient, StreamEvent } from '@/api/client.types';
import { GaiaConsentDeclinedError, GaiaNetworkError } from '@/api/errors';
import { createFakeClient } from '@/api/fake';
import { forgetCloudProvider, forgetPcConsent, isCloudAllowed, loadCloudConsent, resetCloudConsentForTest } from '@/state/cloudConsent';
import { answerConsent, cancelConsentAsks, isHeldForConsent, useCloudConsentPrompt } from '@/state/cloudConsentPrompt';
import { useConnectionStore } from '@/state/connection';

import { withCloudConsent } from './guard';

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
const GUARDED = ['sendFollowUp', 'sendUserInput', 'retryWith', 'createSchedule', 'editSchedule', 'runSchedule', 'updateScheduleStatus', 'automationAction', 'createGoal', 'approveGoal', 'retryGoal', 'consolidateMemory', 'reconcileMemory'] as const;

function pc(session: object = LOCAL, active: object = ACTIVE.local, key = 'pc-1') {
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
    ['consolidateMemory', (c) => c.consolidateMemory()],
    ['reconcileMemory', (c) => c.reconcileMemory()],
];

beforeEach(async () => {
    cancelConsentAsks();
    await AsyncStorage.clear();
    resetCloudConsentForTest();
});

describe('withCloudConsent', () => {
    it.each([...CHAT_CALLS, ...JOB_CALLS])('%s waits for the answer, then goes', async (name, call) => {
        const { client, out } = pc(FIREWORKS, ACTIVE.cloud);
        const done = call(client);
        await settle();
        expect(out).toEqual([]);
        expect(asks()).toHaveLength(1);
        expect(asks()[0]).toMatchObject({ place: { where: 'cloud', provider: 'fireworks', name: 'Fireworks AI' } });
        await answer(true);
        await done;
        expect(out).toEqual([name]);
        expect(isCloudAllowed('pc-1', 'fireworks')).toBe(true);
    });

    it.each([...CHAT_CALLS, ...JOB_CALLS])('%s never goes out after Cancel, and nothing is remembered', async (_name, call) => {
        const { client, out } = pc(FIREWORKS, ACTIVE.cloud);
        const done = expect(call(client)).rejects.toBeInstanceOf(GaiaConsentDeclinedError);
        await settle();
        await answer(false);
        await done;
        expect(out).toEqual([]);
        expect(isCloudAllowed('pc-1', 'fireworks')).toBe(false);
    });

    it.each([...CHAT_CALLS.filter(([name]) => name !== 'retryWith'), ...JOB_CALLS])('%s goes straight out to a model on the PC', async (name, call) => {
        const { client, out } = pc();
        await call(client);
        expect(out).toEqual([name]);
        expect(asks()).toEqual([]);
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

    it('one answer covers two chats waiting on the same provider', async () => {
        const { client, out } = pc(FIREWORKS);
        const both = Promise.all([send(client, 'a'), send(client, 'b')]);
        await settle();
        expect(asks()).toHaveLength(1);
        await answer(true);
        await both;
        expect(out).toHaveLength(2);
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

it("the app makes its PC client in one place, behind the guard", () => {
    const root = join(__dirname, '../..');
    const made = readdirSync(root, { recursive: true, encoding: 'utf8' })
        .filter((f) => /\.tsx?$/.test(f) && !/\.test\.|^api\//.test(f))
        .filter((f) => /createHttpClient\(/.test(readFileSync(join(root, f), 'utf8')));
    expect(made).toEqual(['app/_layout.tsx']);
    expect(readFileSync(join(root, made[0]!), 'utf8')).toContain('withCloudConsent(createHttpClient(');
});
