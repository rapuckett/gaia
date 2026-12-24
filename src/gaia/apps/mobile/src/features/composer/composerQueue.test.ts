// Copyright(C) 2026 Advanced Micro Devices, Inc. All rights reserved.
// SPDX-License-Identifier: MIT

import { enqueue } from '@webui/utils/messageQueue';

import { GaiaApiError, GaiaNetworkError } from '@/api/errors';

import type { GaiaClient } from '@/api/client.types';

import { adoptWaiting, RESTORE_SETTLE_MS, draftWithEdited, flushHeld, isReturning, restoreStopped, setReturning, settleOffered, useComposerQueueStore, type HeldMessage } from './composerQueue';

const NEW_CHAT = '';
const queue = (chat: string) => useComposerQueueStore.getState().byChat[chat] ?? [];

function hold(chat: string, text: string) {
    useComposerQueueStore.setState((s) => ({ byChat: { ...s.byChat, [chat]: enqueue(queue(chat), text, 'queued') } }));
}

/** For messages that ask nothing again. */
const never = async () => undefined;

describe('flushHeld', () => {
    beforeEach(() => useComposerQueueStore.setState({ byChat: {} }));

    it('sends text held before the chat existed, in order, and empties the queue', async () => {
        hold(NEW_CHAT, 'first');
        hold(NEW_CHAT, 'second');
        const sent: string[] = [];
        adoptWaiting('chat-1');
        await flushHeld('chat-1', async (_id, text) => void sent.push(text), never);
        expect(sent).toEqual(['first', 'second']);
        expect(queue('chat-1')).toEqual([]);
        expect(queue(NEW_CHAT)).toEqual([]);
    });

    it('leaves the new-chat line alone when another chat sends', async () => {
        hold(NEW_CHAT, 'first');
        const send = jest.fn();
        await flushHeld('chat-1', send, never);
        expect(send).not.toHaveBeenCalled();
        expect(queue(NEW_CHAT)).toHaveLength(1);
    });

    it('keeps a message whose send failed, and holds back the ones behind it', async () => {
        hold('chat-1', 'first');
        hold('chat-1', 'second');
        const send = jest.fn().mockRejectedValue(new Error('no connection'));
        await flushHeld('chat-1', send, never);
        expect(send).toHaveBeenCalledTimes(1);
        expect(queue('chat-1').map((m) => [m.text, m.state, m.error])).toEqual([
            ['first', 'failed', 'no connection'],
            ['second', 'queued', undefined],
        ]);
    });

    it('keeps a failed send as translatable data, not the error message text', async () => {
        hold('chat-1', 'first');
        await flushHeld('chat-1', jest.fn().mockRejectedValue(new GaiaNetworkError('http://pc:4200', new Error('refused'))), never);
        const [failed] = queue('chat-1');
        expect(failed.state).toBe('failed');
        expect(failed.error).not.toMatch(/mobileApp\.|\{/);
        expect(failed.failure).toMatchObject({ messageKey: 'mobileApp.error.network', params: { url: 'http://pc:4200', reason: 'refused' } });
        expect(JSON.parse(JSON.stringify(failed)).failure.messageKey).toBe('mobileApp.error.network');
    });

    it('drops the whole queue, without Not sent, when the send finds the chat deleted', async () => {
        const warn = jest.spyOn(console, 'warn').mockImplementation(() => undefined);
        hold('chat-1', 'first');
        hold('chat-1', 'second');
        const send = jest.fn().mockRejectedValue(new GaiaApiError(404, 'Session not found'));
        await flushHeld('chat-1', send, never);
        expect(send).toHaveBeenCalledTimes(1);
        expect(queue('chat-1')).toEqual([]);
        warn.mockRestore();
    });

    it('keeps a question asked again when only the one it replaces is gone', async () => {
        const [asked] = enqueue([], 'first', 'queued');
        useComposerQueueStore.setState({ byChat: { 'chat-1': [{ ...asked, replaceFrom: 1 } as HeldMessage] } });
        const send = jest.fn().mockRejectedValue(new GaiaApiError(404, 'The question to ask again is no longer in this chat.'));
        await flushHeld('chat-1', send, async () => 1);
        expect(send).toHaveBeenCalledWith('chat-1', 'first', 1);
        expect(queue('chat-1').map((m) => [m.text, m.state])).toEqual([['first', 'failed']]);
    });

    it('sends nothing for a question taken out of the queue while the chat was read', async () => {
        const [asked] = enqueue([], 'first', 'queued');
        useComposerQueueStore.setState({ byChat: { 'chat-1': [{ ...asked, replaceFrom: 1 } as HeldMessage] } });
        const send = jest.fn();
        await flushHeld('chat-1', send, async () => {
            useComposerQueueStore.setState({ byChat: { 'chat-1': [] } });
            return 1;
        });
        expect(send).not.toHaveBeenCalled();
    });
});

describe('settleOffered', () => {
    beforeEach(() => useComposerQueueStore.setState({ byChat: {}, drafts: {}, returning: [] }));

    it('drops the queue, without Not sent, when GAIA says the chat is gone', async () => {
        const warn = jest.spyOn(console, 'warn').mockImplementation(() => undefined);
        hold('chat-1', 'offered');
        hold('chat-1', 'later');
        const [offered] = queue('chat-1');
        useComposerQueueStore.setState((s) => ({ byChat: { 'chat-1': s.byChat['chat-1'].map((m) => (m.id === offered.id ? { ...m, state: 'delivered' as const } : m)) } }));
        setReturning('chat-1', true);
        const client = { getFollowUpOutcome: jest.fn().mockRejectedValue(new GaiaApiError(404, 'Session not found')) } as unknown as GaiaClient;
        await settleOffered(client, 'chat-1');
        expect(queue('chat-1')).toEqual([]);
        expect(isReturning('chat-1')).toBe(false);
        warn.mockRestore();
    });

    it('still marks an offered message Not sent on any other failure', async () => {
        hold('chat-1', 'offered');
        const [offered] = queue('chat-1');
        useComposerQueueStore.setState((s) => ({ byChat: { 'chat-1': s.byChat['chat-1'].map((m) => (m.id === offered.id ? { ...m, state: 'delivered' as const } : m)) } }));
        const client = { getFollowUpOutcome: jest.fn().mockRejectedValue(new GaiaApiError(500, 'boom')) } as unknown as GaiaClient;
        await settleOffered(client, 'chat-1');
        expect(queue('chat-1').map((m) => m.state)).toEqual(['failed']);
    });
});

describe('restoreStopped', () => {
    beforeEach(() => useComposerQueueStore.setState({ byChat: {}, drafts: {}, returning: [] }));

    it('does not send a stopped chat\'s queue', async () => {
        hold('chat-1', 'first');
        setReturning('chat-1', true);
        const send = jest.fn();
        await flushHeld('chat-1', send, never);
        expect(send).not.toHaveBeenCalled();
        expect(queue('chat-1').map((m) => m.text)).toEqual(['first']);
    });

    it('returns the queued text to the end of the draft and ends the stop', async () => {
        useComposerQueueStore.setState({ drafts: { 'chat-1': 'typed ' } });
        hold('chat-1', 'first');
        hold('chat-1', 'second');
        setReturning('chat-1', true);
        expect(await restoreStopped(null, 'chat-1')).toBe('done');
        expect(useComposerQueueStore.getState().drafts['chat-1']).toBe('typed\n\nfirst\n\nsecond');
        expect(queue('chat-1')).toEqual([]);
        expect(isReturning('chat-1')).toBe(false);
    });

    it('keeps a message GAIA cannot confirm as Not sent and restores the rest', async () => {
        hold('chat-1', 'read?');
        hold('chat-1', 'later');
        const [offered] = queue('chat-1');
        useComposerQueueStore.setState((s) => ({ byChat: { 'chat-1': s.byChat['chat-1'].map((m) => (m.id === offered.id ? { ...m, state: 'delivered' as const } : m)) } }));
        setReturning('chat-1', true);
        const client = { getFollowUpOutcome: jest.fn().mockResolvedValue({ returned: [], taken: [] }) } as unknown as GaiaClient;
        expect(await restoreStopped(client, 'chat-1')).toBe('done');
        expect(useComposerQueueStore.getState().drafts['chat-1']).toBe('later');
        expect(queue('chat-1').map((m) => [m.text, m.state, m.error])).toEqual([['read?', 'failed', { key: 'queue.errorUnconfirmed' }]]);
    });

    function unsettled() {
        hold('chat-1', 'read?');
        hold('chat-1', 'later');
        const [offered] = queue('chat-1');
        useComposerQueueStore.setState((st) => ({ byChat: { 'chat-1': st.byChat['chat-1'].map((m) => (m.id === offered.id ? { ...m, state: 'delivered' as const } : m)) } }));
        setReturning('chat-1', true);
    }

    it('waits while offline, then restores the texts once the PC answers again', async () => {
        unsettled();
        expect(await restoreStopped(null, 'chat-1')).toBe('waiting');
        expect(isReturning('chat-1')).toBe(true);
        const client = { getFollowUpOutcome: jest.fn().mockResolvedValue({ returned: ['read?'], taken: [] }) } as unknown as GaiaClient;
        expect(await restoreStopped(client, 'chat-1')).toBe('done');
        expect(useComposerQueueStore.getState().drafts['chat-1']).toBe('read?\n\nlater');
        expect(queue('chat-1')).toEqual([]);
    });

    it('after the bound shows an unconfirmable message as Not sent and restores the rest', async () => {
        unsettled();
        const now = jest.spyOn(Date, 'now');
        now.mockReturnValue(1_000);
        expect(await restoreStopped(null, 'chat-1')).toBe('waiting');
        now.mockReturnValue(1_000 + RESTORE_SETTLE_MS);
        expect(await restoreStopped(null, 'chat-1')).toBe('done');
        now.mockRestore();
        expect(useComposerQueueStore.getState().drafts['chat-1']).toBe('later');
        expect(queue('chat-1').map((m) => [m.text, m.state, m.error])).toEqual([['read?', 'failed', { key: 'queue.errorUnconfirmed' }]]);
        expect(isReturning('chat-1')).toBe(false);
    });

    it('reports a draft that cannot be saved and keeps the queue unsent', async () => {
        hold('chat-1', 'first');
        setReturning('chat-1', true);
        const real = useComposerQueueStore.setState;
        const spy = jest.spyOn(useComposerQueueStore, 'setState').mockImplementation(() => {
            throw new Error('full');
        });
        const logged = jest.spyOn(console, 'error').mockImplementation(() => undefined);
        expect(await restoreStopped(null, 'chat-1')).toBe('failed');
        expect(logged).toHaveBeenCalled();
        logged.mockRestore();
        spy.mockRestore();
        expect(useComposerQueueStore.setState).toBe(real);
        expect(queue('chat-1').map((m) => m.text)).toEqual(['first']);
        expect(isReturning('chat-1')).toBe(true);
    });
});

describe('draftWithEdited', () => {
    it('puts a message taken back from the queue ahead of what was typed since', () => {
        expect(draftWithEdited('queued one', '')).toBe('queued one');
        expect(draftWithEdited('queued one', '   ')).toBe('queued one');
        expect(draftWithEdited('queued one', 'typed later')).toBe('queued one\n\ntyped later');
    });
});
