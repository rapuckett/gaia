// Copyright(C) 2026 Advanced Micro Devices, Inc. All rights reserved.
// SPDX-License-Identifier: MIT

import { translator } from '@webui/i18n/translator';

import { GaiaApiError } from '@/api/errors';
import { createFakeClient } from '@/api/fake';
import type { Session } from '@/api/client.types';

import { buildChatSections, chatListState, copyRowText, deleteConfirmLabel, msUntilNextMidnight, NO_LIVE_RUNS, rowFailure, rowText, runCounts, runsLabel, searchedSessions, type ChatRow, type ChatSection } from './chatList';

const t = translator('en');

const NOW = new Date(2026, 10, 12, 12, 0, 0);
const hoursAgo = (h: number) => new Date(NOW.getTime() - h * 3_600_000).toISOString();

function session(id: string, over: Partial<Session> = {}): Session {
    return {
        id,
        title: `Chat ${id}`,
        created_at: hoursAgo(100),
        updated_at: hoursAgo(1),
        model: 'm',
        system_prompt: null,
        message_count: 1,
        document_ids: [],
        ...over,
    };
}

async function listed(sessions: Session[]) {
    return (await createFakeClient({ sessions }).listSessions()).sessions;
}

describe('buildChatSections', () => {
    it('puts Needs you first, then Pinned, then recency buckets, each chat once', async () => {
        const sessions = await listed([
            session('old', { updated_at: hoursAgo(24 * 40) }),
            session('today'),
            session('pin', { pinned: true, updated_at: hoursAgo(2) }),
            session('ask', { updated_at: hoursAgo(3), pinned: true }),
            session('yday', { updated_at: hoursAgo(30) }),
            session('bg', { kind: 'eval' }),
        ]);
        const live = { ...NO_LIVE_RUNS, awaiting: { ask: {} } };
        const sections = buildChatSections({ sessions, live, now: NOW });
        expect(sections.map((s) => [s.key, s.data.map((r) => r.id)])).toEqual([
            ['sidebar.group.needsYou', ['ask']],
            ['sidebar.group.pinned', ['pin']],
            ['sidebar.group.today', ['today']],
            ['sidebar.group.yesterday', ['yday']],
            ['sidebar.group.older', ['old']],
        ]);
        expect(sections[0].titleKey).toBe('sidebar.group.needsYou');
    });

    it('hides a read done dot but keeps failed and unread-done ones', () => {
        const sessions = [
            session('read', { last_run_status: 'done' }),
            session('news', { last_run_status: 'done', unread: true }),
            session('halted', { last_run_status: 'stopped', unread: true }),
            session('haltedRead', { last_run_status: 'stopped' }),
            session('bad', { last_run_status: 'failed' }),
            session('open', { last_run_status: 'done', unread: true }),
        ];
        const rows = Object.fromEntries(
            buildChatSections({ sessions, activeId: 'open', now: NOW })
                .flatMap((s) => s.data)
                .map((r) => [r.id, r]),
        );
        expect(rows.read.dot).toBeNull();
        expect(rows.news).toMatchObject({ dot: 'done', unread: true });
        // A turn the user stopped is not a finished answer.
        expect(rows.halted.dot).toBe('stopped');
        expect(rows.haltedRead.dot).toBeNull();
        expect(rows.bad.dot).toBe('failed');
        expect(rows.open).toMatchObject({ unread: false, active: true, dot: null });
    });

    it('names the status word, with a question for a chat that asks one, and carries the icon', () => {
        const live = { ...NO_LIVE_RUNS, running: ['run'], queued: ['wait'], awaiting: { ask: 'question', ok: 'permission' } };
        const rows = Object.fromEntries(
            buildChatSections({
                sessions: [session('run', { icon: 'code', icon_hue: 'violet' }), session('wait'), session('ask'), session('ok'), session('quiet')],
                live,
                now: NOW,
            })
                .flatMap((s) => s.data)
                .map((r) => [r.id, r]),
        );
        expect(rows.run).toMatchObject({ word: 'row.status.running', icon: 'code', iconHue: 'violet' });
        expect(rows.wait.word).toBe('row.status.inLine');
        expect(rows.ask.word).toBe('row.status.question');
        expect(rows.ok.word).toBe('row.status.waiting');
        expect(rows.quiet).toMatchObject({ dot: null, word: null, icon: undefined });
    });

    it('reports place in line and unsent counts from the queues', () => {
        const live = { ...NO_LIVE_RUNS, queued: ['x', 'a'] };
        const [section] = buildChatSections({
            sessions: [session('a', { private: true })],
            live,
            queues: { a: [{ state: 'queued' }, { state: 'failed' }] },
            now: NOW,
        });
        expect(section.data[0]).toMatchObject({ dot: 'queued', place: 2, private: true, unsent: 2, failed: 1 });
    });
});

describe('deleteConfirmLabel', () => {
    it('glosses the Arabic once, with the English sentence whole', () => {
        const bare = (text: string) => text.replace(/[\u2066-\u2069]/g, '');
        const label = bare(deleteConfirmLabel({ unsent: 0 }, translator('ar')));
        expect(label.match(/\(/g)).toHaveLength(1);
        expect(label).toContain('(Delete? Tap again)');
        expect(bare(deleteConfirmLabel({ unsent: 2 }, translator('en')))).toBe('Delete 2 unsent? Tap again');
    });
});

describe('copyRowText', () => {
    const row = { id: 'abc-123', title: 'Trip plan' };

    it('copies the id or the title and says it worked; a failed copy says why', async () => {
        const write = jest.fn(() => Promise.resolve());
        expect(await copyRowText('copyId', row, t, write)).toEqual({ tone: 'success', message: 'Session ID copied' });
        expect(write).toHaveBeenLastCalledWith('abc-123');
        expect(await copyRowText('copyTitle', row, t, write)).toEqual({ tone: 'success', message: 'Title copied' });
        expect(write).toHaveBeenLastCalledWith('Trip plan');
        jest.spyOn(console, 'error').mockImplementation(() => undefined);
        const failed = await copyRowText('copyId', row, t, () => Promise.reject(new Error('denied')));
        expect(failed).toEqual({ tone: 'danger', message: "Couldn't copy: denied" });
    });
});

describe('runsLabel', () => {
    it('counts the chats that need you, work and wait, and says nothing when none does', () => {
        const row = (id: string, dot: ChatRow['dot']): ChatRow => ({ id, title: id, active: false, unread: false, dot, place: 0, private: false, pinned: false, unsent: 0, failed: 0, word: null });
        const sections = [{ key: 'today', titleKey: 'sidebar.group.today', data: [row('a', 'running'), row('b', 'running'), row('c', 'waiting'), row('d', 'queued'), row('e', null)] }] as unknown as ChatSection[];
        expect(runsLabel(runCounts(sections), t)).toBe('1 chat needs you, 2 chats working, 1 chat waiting for the GPU');
        expect(runsLabel(runCounts([]), t)).toBeNull();
    });
});

describe('rowText', () => {
    const base: ChatRow = { id: 'a', title: 'Taxes', active: false, unread: false, dot: null, place: 0, private: false, pinned: false, unsent: 0, failed: 0, word: null };

    it('joins title, status, note and unread into the aria label', () => {
        const text = rowText({ ...base, dot: 'queued', place: 2, unsent: 3, unread: true }, t);
        expect(text.status).toBe('Waiting for the GPU, 2nd in line');
        expect(rowText({ ...base, dot: 'queued', place: 1 }, t).note).toBe('Next in line');
        expect(text.note).toBe('2nd in line · 3 to send');
        expect(text.noteFailed).toBe(false);
        expect(text.aria).toBe('Taxes, Waiting for the GPU, 2nd in line, 3 to send, unread');
    });

    it('says not sent, in the failed tone, when any queued message failed', () => {
        const text = rowText({ ...base, unsent: 3, failed: 1 }, t);
        expect(text).toMatchObject({ note: '1 not sent', noteFailed: true, aria: 'Taxes, 1 not sent' });
    });

    it('has no status or note on a quiet row', () => {
        expect(rowText(base, t)).toMatchObject({ status: null, note: null, aria: 'Taxes' });
    });
});

describe('chatListState', () => {
    it('is empty only once loaded with no visible chats, and error wins over pending', () => {
        expect(chatListState({ isPending: true, isError: false }, [])).toBe('loading');
        expect(chatListState({ isPending: false, isError: true }, [])).toBe('error');
        expect(chatListState({ isPending: true, isError: true }, [])).toBe('error');
        expect(chatListState({ isPending: false, isError: false }, [])).toBe('empty');
        expect(chatListState({ isPending: false, isError: false }, buildChatSections({ sessions: [session('a')], now: NOW }))).toBe('list');
    });
});

describe('rowFailure', () => {
    const en = translator('en');

    it('keeps the PC text off the sentence, and never shows a raw key or JSON', () => {
        expect(rowFailure('delete', new Error('Chat is running'), en)).toEqual({ message: 'Could not delete the chat.', detail: 'Chat is running' });
        expect(rowFailure('rename', 'boom', en)).toEqual({ message: 'Could not rename the chat.' });
        expect(rowFailure('unpin', new Error(''), en).detail).toBeUndefined();
        expect(rowFailure('markRead', new Error('offline'), en)).toEqual({ message: 'Could not mark the chat read.', detail: 'offline' });
        const http = rowFailure('delete', new GaiaApiError(409, 'Chat is running'), en);
        expect(http.detail).toBe('Chat is running');
        expect(`${http.message}${http.detail}`).not.toMatch(/mobileApp\.error|\{/);
    });
});

describe('rowFailure detail', () => {
    it('never repeats the sentence as its own detail', () => {
        const en = translator('en');
        const same = rowFailure('delete', new GaiaApiError(409, 'Could not delete the chat.'), en);
        expect(same.detail).not.toBe(same.message);
    });
});

describe('day rollover', () => {
    it('moves a chat from Today to Yesterday once the next local midnight passes', () => {
        const evening = new Date(2026, 10, 12, 23, 59, 0);
        const chat = session('a', { updated_at: new Date(2026, 10, 12, 20, 0, 0).toISOString() });
        const titles = (now: Date) => buildChatSections({ sessions: [chat], now }).map((s) => s.key);
        expect(titles(evening)).toEqual(['sidebar.group.today']);
        const wait = msUntilNextMidnight(evening);
        expect(wait).toBe(60_000);
        expect(titles(new Date(evening.getTime() + wait))).toEqual(['sidebar.group.yesterday']);
    });
});

describe('chat search', () => {
    const messages = { b: [{ id: 1, session_id: 'b', role: 'user' as const, content: 'Where is my Résumé draft?', rag_sources: null, created_at: hoursAgo(1) }] };

    it('keeps title matches and message hits, folds case and accents, and says when the backend capped the list', async () => {
        const chats = [session('a', { title: 'Resume tips' }), session('b'), session('c')];
        const client = createFakeClient({ sessions: chats, messages, searchLimit: 1 });
        const found = await client.searchSessions('RESUME', false);
        expect(found.results.map((r) => [r.session_id, r.field])).toEqual([['a', 'title']]);
        expect(found.truncated).toBe(true);

        const all = await createFakeClient({ sessions: chats, messages }).searchSessions('resume', false);
        const hits = new Map(all.results.map((r) => [r.session_id, r]));
        expect(hits.get('b')?.snippet).toEqual({ before: 'Where is my ', match: 'Résumé', after: ' draft?' });
        expect(searchedSessions(chats, 'resume', hits).map((s) => s.id)).toEqual(['a', 'b']);
        expect(searchedSessions(chats, 'zzz', new Map())).toEqual([]);
    });
});
