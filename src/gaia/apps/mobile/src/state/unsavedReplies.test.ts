// Copyright(C) 2026 Advanced Micro Devices, Inc. All rights reserved.
// SPDX-License-Identifier: MIT

import type { Message } from '@/api/client.types';

import { withUnsaved, type UnsavedReply } from './unsavedReplies';

const message = (id: number, role: 'user' | 'assistant', content: string): Message => ({ id, session_id: 's', role, content, created_at: '2026-12-25T00:00:00Z', rag_sources: null });
const reply = (over: Partial<UnsavedReply>): UnsavedReply => ({ id: -900, question: message(3, 'user', 'q'), after: 2, endedAt: '', content: 'kept', events: [], done: { type: 'done' }, ...over });
const row = (r: UnsavedReply) => message(r.id, 'assistant', r.content);
const ids = (saved: Message[], replies: UnsavedReply[]) => withUnsaved(saved, replies, row).map((m) => m.id);
const saved = [message(1, 'user', 'a'), message(2, 'assistant', 'b'), message(3, 'user', 'q')];

describe('the chat with a reply the PC could not save', () => {
    it('puts it under its question, where later messages leave it', () => {
        expect(ids(saved, [reply({})])).toEqual([1, 2, 3, -900]);
        expect(ids([...saved, message(4, 'user', 'next'), message(5, 'assistant', 'ok')], [reply({})])).toEqual([1, 2, 3, -900, 4, 5]);
    });

    it('brings the question along when the PC does not list it', () => {
        const question = message(-800, 'user', 'q');
        expect(ids(saved.slice(0, 2), [reply({ question })])).toEqual([1, 2, -800, -900]);
        expect(ids([...saved.slice(0, 2), message(6, 'user', 'next')], [reply({ question })])).toEqual([1, 2, -800, -900, 6]);
        // Saved after all, under its own id: shown once.
        expect(ids(saved, [reply({ question })])).toEqual([1, 2, 3, -900]);
    });

    it('goes with a chat cut back to before it', () => {
        expect(ids(saved.slice(0, 2), [reply({})])).toEqual([1, 2]);
        expect(ids([], [reply({ question: message(-800, 'user', 'q') })])).toEqual([]);
    });
});
