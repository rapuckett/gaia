// Copyright(C) 2026 Advanced Micro Devices, Inc. All rights reserved.
// SPDX-License-Identifier: MIT

import AsyncStorage from '@react-native-async-storage/async-storage';
import { QueryClient } from '@tanstack/react-query';

import { createFakeClient } from '@/api/fake';
import { resumeUndecided, retryLastTurn, sendTurn } from '@/data/chatStream';
import { queryKeys } from '@/data/queries';
import { flushHeld, NEW_CHAT, queueUnsent, settleOffered, takeFirst, useComposerQueueStore, type HeldMessage } from '@/features/composer/composerQueue';
import { keepUnsent } from '@/features/composer/keepUnsent';
import { DEFAULT_SWITCHES, useNewChatSwitches } from '@/features/composer/newChatChoices';
import { startMaking, useNewChatLine } from '@/features/composer/newChatLine';
import { createNewChat } from '@/features/new-chat/createNewChat';
import { loadNewChatRoom, saveNewChatRoom, useNewChatRoomStore } from '@/features/new-chat/newChatRoom';
import { useAgentPickStore } from '@/features/setup/steps/agentPick';
import { allowCloud, isCloudAllowed, resetCloudConsentForTest } from '@/state/cloudConsent';
import { askConsent, useCloudConsentPrompt } from '@/state/cloudConsentPrompt';
import { useConnectionStore } from '@/state/connection';
import { useChatStreamStore } from '@/state/chatStreams';
import { useDemoStore } from '@/state/demo';
import { writeNewChatDraft } from '@/state/newChatDraft';
import { markPcReached, resetLastReachedThrottle } from '@/state/pcLastReached';
import { noteUndecided, useUndecidedStore } from '@/state/undecidedSends';
import { writeUnsent } from '@/state/unsentMessages';

import { enterDemoState, leaveDemoState } from './appState';

const PC = { baseUrl: 'https://192.168.1.20:4243', pcId: 'a1'.repeat(16), pinned: true as const };
const UNSENT = `gaia:draft:unsent:${PC.pcId}`;
// A file goes to the PC as soon as it is picked, so a waiting message holds a link to it and nothing on this phone.
const REAL_TEXT = 'real question\n\n[notes.txt](/api/files/uploads/real-notes.txt)';
const REAL = { undecided: {}, held: { 'real-chat': [{ id: 1, text: REAL_TEXT, state: 'queued' }] }, box: 'real draft' };

const settle = () => new Promise((resolve) => setTimeout(resolve, 10));
const saved = async () => Object.fromEntries(await AsyncStorage.multiGet(await AsyncStorage.getAllKeys()));
const texts = () => Object.values(useComposerQueueStore.getState().byChat).flat().map((m) => m.text);
const queued = (id: number, text: string, state: HeldMessage['state'] = 'queued'): HeldMessage => ({ id, text, state });

const phase = (next: 'on' | 'off') => useDemoStore.setState({ phase: next });
function enter() {
    enterDemoState();
    phase('on');
}
function leave() {
    phase('off');
    leaveDemoState();
}

beforeEach(async () => {
    await AsyncStorage.clear();
    resetCloudConsentForTest();
    resetLastReachedThrottle();
    useNewChatRoomStore.setState({ room: null });
    useConnectionStore.setState({ connection: null });
});
afterEach(() => {
    if (useDemoStore.getState().phase !== 'off') leave();
    useConnectionStore.setState({ connection: null });
});

describe('messages that wait for a PC', () => {
    it("are not seen, changed or joined by the demo's, and come back when it ends", async () => {
        await AsyncStorage.setItem(UNSENT, JSON.stringify(REAL));
        const before = await saved();
        enter();
        let stop = keepUnsent();
        await settle();
        expect(texts()).toEqual([]);

        const inDemo = () => {
            useComposerQueueStore.setState({ byChat: { 'demo-garden': [queued(2, 'demo question')], [NEW_CHAT]: [queued(3, 'demo first')] }, drafts: { [NEW_CHAT]: 'demo draft' } });
            useNewChatSwitches.setState({ private: true, internet: false, mode: 'full_access' });
            noteUndecided('demo-garden', { text: 'demo undecided', known: null, at: new Date().toISOString() });
        };
        inDemo();
        await settle();
        // The one way a PC and the demo meet: it connects, and the demo ends a moment later.
        useConnectionStore.setState({ connection: PC });
        inDemo();
        await settle();
        expect(texts()).toEqual(['demo question', 'demo first']);
        expect(await saved()).toEqual(before);

        stop();
        leave();
        expect(texts()).toEqual([]);
        expect(useUndecidedStore.getState().byChat).toEqual({});
        expect(useNewChatSwitches.getState()).toEqual(DEFAULT_SWITCHES);

        stop = keepUnsent();
        await settle();
        expect(texts()).toEqual([REAL_TEXT]);
        expect(useComposerQueueStore.getState().drafts[NEW_CHAT]).toBe('real draft');
        expect(JSON.stringify(await saved())).not.toContain('demo');
        stop();
    });

    it('are never saved for a PC by the demo, whatever saves them', async () => {
        useConnectionStore.setState({ connection: PC });
        enter();
        writeUnsent(PC.pcId, { undecided: {}, held: {}, box: 'demo' });
        writeNewChatDraft(PC.pcId, 'demo');
        markPcReached(PC.pcId);
        useAgentPickStore.getState().remember({ id: 'gaiacpp', download: true, current: 'gaiapy' });
        await settle();
        expect(await saved()).toEqual({});
    });

    it('leave no new chat being made on the other side', () => {
        const done = startMaking();
        enter();
        expect(useNewChatLine.getState().making).toEqual([]);
        done();
        startMaking();
        leave();
        expect(useNewChatLine.getState().making).toEqual([]);
    });

    it('bring no mode of their texts to the other side', () => {
        useNewChatLine.setState({ returnedMode: 'full_access' });
        enter();
        expect(useNewChatLine.getState().returnedMode).toBeNull();
        useNewChatLine.setState({ returnedMode: 'full_access' });
        leave();
        expect(useNewChatLine.getState().returnedMode).toBeNull();
    });
});

describe.each([
    ['the demo', enter, leave],
    ['a PC', () => undefined, enter],
])('work begun on %s that ends on the other side', (_name, begin, cross) => {
    it.each(['taken', 'refused', 'failed'])('a send that is %s changes no waiting message', async (how) => {
        begin();
        useComposerQueueStore.setState({ byChat: { chat: [queued(1, 'first'), queued(2, 'second')] } });
        let end!: { resolve(v: boolean): void; reject(e: Error): void };
        const send = jest.fn(() => new Promise<boolean>((resolve, reject) => (end = { resolve, reject })));
        const flushing = flushHeld('chat', send, async () => undefined);
        cross();
        const other = { chat: [queued(1, 'theirs', 'starting')] };
        useComposerQueueStore.setState({ byChat: other });
        if (how === 'failed') end.reject(new Error('gone'));
        else end.resolve(how === 'taken');
        await flushing;
        expect(send).toHaveBeenCalledTimes(1);
        expect(useComposerQueueStore.getState().byChat).toEqual(other);
    });

    it('the outcome of an offered message changes none', async () => {
        begin();
        useComposerQueueStore.setState({ byChat: { chat: [queued(1, 'first', 'delivered')] } });
        const client = createFakeClient();
        let answer!: (outcome: { taken: string[]; returned: string[] }) => void;
        jest.spyOn(client, 'getFollowUpOutcome').mockReturnValue(new Promise((resolve) => (answer = resolve)) as never);
        const settling = settleOffered(client, 'chat');
        cross();
        const other = { chat: [queued(1, 'first', 'delivered')] };
        useComposerQueueStore.setState({ byChat: other });
        answer({ taken: ['first'], returned: [] });
        await settling;
        expect(useComposerQueueStore.getState().byChat).toEqual(other);
    });

    it("a new chat's first message changes none, and its chat gets no message", async () => {
        begin();
        useComposerQueueStore.setState({ byChat: { [NEW_CHAT]: [queued(1, 'first')] } });
        const first = takeFirst()!;
        const client = createFakeClient();
        const session = await client.createSession({});
        let made!: () => void;
        const making = createNewChat(client, () => new Promise((resolve) => (made = () => resolve(session))), () => DEFAULT_SWITCHES);
        cross();
        const other = { [NEW_CHAT]: [queued(1, 'theirs', 'starting')] };
        useComposerQueueStore.setState({ byChat: other });
        made();
        expect(await making).toBeNull();
        first.failed(new Error('gone'));
        first.handedOver();
        first.sent();
        expect(useComposerQueueStore.getState().byChat).toEqual(other);
    });

    it('a new chat that could not be made is not reported there', async () => {
        begin();
        let refuse!: (e: Error) => void;
        const making = createNewChat(createFakeClient(), () => new Promise((_resolve, reject) => (refuse = reject)), () => DEFAULT_SWITCHES);
        cross();
        refuse(new Error('gone'));
        expect(await making).toBeNull();
    });

    it('a turn gives its message back to no one, and a retry starts none', async () => {
        begin();
        const client = createFakeClient();
        const deps = { client, queryClient: new QueryClient() };
        const [keep, onQueuedOutcome, onDeclined] = [jest.fn(), jest.fn(), jest.fn()];
        jest.spyOn(client, 'sendMessage').mockImplementation(async function* () {
            await settle();
            yield* [];
            throw new Error('gone');
        });
        let read!: (list: { messages: []; total: number }) => void;
        jest.spyOn(client, 'getMessages').mockReturnValue(new Promise((resolve) => (read = resolve)));
        expect(sendTurn(deps, 'chat', 'first', { keep, onQueuedOutcome, waitWhenUndecided: true })).toBe(true);
        expect(sendTurn(deps, 'spoken', 'first', { keep, onDeclined })).toBe(true);
        const retry = retryLastTurn(deps, 'other', null, keep);
        cross();
        read({ messages: [], total: 0 });
        expect(await retry).toBe(false);
        await settle();
        await settle();
        for (const told of [keep, onQueuedOutcome, onDeclined]) expect(told).not.toHaveBeenCalled();
        expect(useChatStreamStore.getState().turns).toEqual({});
        expect(useUndecidedStore.getState().byChat).toEqual({});
        deps.queryClient.clear();
    });
});

describe('a message on its way to the PC when the demo starts', () => {
    const TEXT = 'on its way';
    const HELLO = { id: 4, session_id: 'chat', role: 'user' as const, content: 'hello', created_at: '2026-12-24T09:00:00Z', rag_sources: null };
    const SAVED = { ...HELLO, id: 5, content: TEXT };

    /** Into the demo and out again, with the PC and its kept messages back afterwards. */
    async function throughTheDemo(stop: () => void, during: () => unknown) {
        await settle();
        stop();
        useConnectionStore.setState({ connection: null });
        enter();
        await during();
        await settle();
        leave();
        useConnectionStore.setState({ connection: PC });
        const again = keepUnsent();
        await settle();
        return again;
    }

    // When the PC saved the copy, against when this phone sent it.
    const copy = (savedAfterMs: number) => ({ ...SAVED, created_at: new Date(Date.now() + savedAfterMs).toISOString() });
    const HOUR = 3_600_000;

    it.each([
        ['is recognized as sent when the chat, read just before, holds it', [HELLO], 0, () => [HELLO, SAVED], []],
        ['is recognized by when the PC saved it when the chat was last read long before', [HELLO], HOUR, () => [HELLO, copy(0)], []],
        ['is shown once as Not sent, with why, when the same text was saved at another time', [HELLO], HOUR, () => [HELLO, copy(-HOUR / 2)], [[TEXT, 'failed', 'queue.errorSameText']]],
        ['is shown once as Not sent when the chat does not hold it', [HELLO], 0, () => [HELLO], [[TEXT, 'failed', undefined]]],
        ['is shown once as Not sent, with why, when the chat was never read', null, 0, () => [HELLO, SAVED], [[TEXT, 'failed', 'queue.errorSameText']]],
    ])('%s, and never goes out again', async (_name, read, readAgo, savedNow, shown) => {
        useConnectionStore.setState({ connection: PC });
        const stop = keepUnsent();
        await settle();
        const client = createFakeClient();
        const deps = { client, queryClient: new QueryClient() };
        const key = queryKeys.messages('chat');
        if (read) deps.queryClient.setQueryData(key, { messages: read, total: read.length }, { updatedAt: Date.now() - readAgo });
        const sentAt = Date.now();
        let accept!: () => void;
        const accepted = new Promise<void>((resolve) => (accept = resolve));
        const send = jest.spyOn(client, 'sendMessage').mockImplementation(async function* () {
            await accepted;
            yield { type: 'done', message_id: 6, content: 'answer' };
        });
        useComposerQueueStore.setState({ byChat: { chat: [queued(1, TEXT)] } });
        const flush = () =>
            flushHeld(
                'chat',
                (chat, text) =>
                    new Promise<boolean>((resolve) => {
                        const started = sendTurn(deps, chat, text, { keep: (t, e, from) => queueUnsent(chat, t, e, from), waitWhenUndecided: true, onQueuedOutcome: (o) => resolve(o.taken) });
                        if (!started) resolve(false);
                    }),
                async () => undefined,
            );
        void flush();
        const stopAgain = await throughTheDemo(stop, accept);

        expect(texts()).toEqual([]);
        const kept = useUndecidedStore.getState().byChat.chat!;
        expect(kept).toEqual([{ id: expect.any(Number), text: TEXT, known: read && [HELLO.id], fresh: !!read && !readAgo, at: expect.any(String) }]);
        expect(Math.abs(Date.parse(kept[0]!.at) - sentAt)).toBeLessThan(5_000);
        await flush();
        const afterwards = savedNow();
        const later = new QueryClient();
        resumeUndecided({ client, queryClient: later }, 'chat', (t, e, from) => queueUnsent('chat', t, e, from));
        await later.fetchQuery({ queryKey: key, queryFn: async () => ({ messages: afterwards, total: afterwards.length }) });
        await settle();
        expect(useUndecidedStore.getState().byChat.chat ?? []).toEqual([]);
        const reason = (m: HeldMessage) => (m.failure?.messageKey === 'queue.errorSameText' ? m.failure.messageKey : undefined);
        expect((useComposerQueueStore.getState().byChat.chat ?? []).map((m) => [m.text, m.state, reason(m)])).toEqual(shown);
        await flush();
        expect(send).toHaveBeenCalledTimes(1);
        stopAgain();
        deps.queryClient.clear();
        later.clear();
    });

    it.each(['during', 'after'])('is kept once, as Not sent, when its new chat was made %s the demo, and makes no second chat by itself', async (when) => {
        useConnectionStore.setState({ connection: PC });
        const stop = keepUnsent();
        await settle();
        const client = createFakeClient();
        const send = jest.spyOn(client, 'sendMessage');
        const session = await client.createSession({});
        let made!: () => void;
        const create = jest.fn(() => new Promise<typeof session>((resolve) => (made = () => resolve(session))));
        useComposerQueueStore.setState({ byChat: { [NEW_CHAT]: [queued(1, TEXT)] } });
        const first = takeFirst()!;
        const making = createNewChat(client, create, () => DEFAULT_SWITCHES);
        const stopAgain = await throughTheDemo(stop, () => when === 'during' && made());
        if (when === 'after') made();

        expect(first.text).toBe(TEXT);
        expect(await making).toBeNull();
        expect((useComposerQueueStore.getState().byChat[NEW_CHAT] ?? []).map((m) => [m.text, m.state])).toEqual([[TEXT, 'failed']]);
        expect(useComposerQueueStore.getState().drafts[NEW_CHAT] ?? '').toBe('');
        expect(useUndecidedStore.getState().byChat).toEqual({});
        // Only the person sends it now.
        expect(takeFirst()).toBeUndefined();
        expect(create).toHaveBeenCalledTimes(1);
        expect(send).not.toHaveBeenCalled();
        stopAgain();
    });
});

describe('cloud consent', () => {
    it('keeps the answers given for a PC through the demo', async () => {
        await allowCloud(PC.pcId, 'fireworks', 'Fireworks AI');
        const before = await saved();
        enter();
        leave();
        expect(isCloudAllowed(PC.pcId, 'fireworks')).toBe(true);
        expect(await saved()).toEqual(before);
    });

    it('answers no to a question left open, and shows none on the other side', async () => {
        const ask = () => askConsent({ key: 'k', about: 'chat', chat: { id: 'c', title: '' }, place: { where: 'unknown' } });
        const real = ask();
        enter();
        expect(await real).toBe(false);
        const demo = ask();
        leave();
        expect(await demo).toBe(false);
        expect(useCloudConsentPrompt.getState()).toEqual(useCloudConsentPrompt.getInitialState());
    });
});

describe('the measured New chat screen', () => {
    const room = { height: 420, layout: 'en:1:390' };
    const other = { height: 99, layout: 'en:1:390' };

    it('is put back after the demo, which saves none of its own', async () => {
        saveNewChatRoom(room);
        await settle();
        const before = await saved();
        enter();
        expect(useNewChatRoomStore.getState().room).toBeNull();
        saveNewChatRoom(other);
        await settle();
        leave();
        expect(useNewChatRoomStore.getState().room).toEqual(room);
        expect(await saved()).toEqual(before);
    });

    it('read before the demo and answered during it, waits for its end', async () => {
        saveNewChatRoom(room);
        await settle();
        useNewChatRoomStore.setState({ room: null });
        const reading = loadNewChatRoom();
        enter();
        await reading;
        expect(useNewChatRoomStore.getState().room).toBeNull();
        leave();
        expect(useNewChatRoomStore.getState().room).toEqual(room);
        useNewChatRoomStore.setState({ room: null });
    });
});
