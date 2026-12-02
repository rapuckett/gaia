// Copyright(C) 2026 Advanced Micro Devices, Inc. All rights reserved.
// SPDX-License-Identifier: MIT

import type { StreamEvent } from '@/api/client.types';

import { followsEnd, savedDocuments, turnDocuments } from './turnDocuments';

const draft = (target: string, text = '# Plan') => ({ type: 'draft', target, text }) as StreamEvent;
const start = { type: 'tool_start', tool: 'write_file' } as StreamEvent;
const result = (success: boolean) => ({ type: 'tool_result', tool: 'write_file', success }) as StreamEvent;

describe('turnDocuments', () => {
    it('shows a draft as writing, then ready when the call succeeds', () => {
        expect(turnDocuments([start, draft('/a/plan.md')], true)).toMatchObject({ cards: [{ path: '/a/plan.md', status: 'writing' }], draft: { status: 'writing' } });
        expect(turnDocuments([start, draft('/a/plan.md'), result(true)], true)).toMatchObject({ cards: [{ status: 'ready' }], draft: null, writes: 1 });
    });

    it('marks a draft stopped when its call fails or the turn ends first', () => {
        expect(turnDocuments([start, draft('/a/plan.md'), result(false)], true).cards[0]?.status).toBe('stopped');
        expect(turnDocuments([draft('/a/plan.md')], false).cards[0]?.status).toBe('stopped');
    });

    it('ignores drafts that are not documents or are empty', () => {
        expect(turnDocuments([draft('/a/run.py'), draft('/a/plan.md', '  ')], true).cards).toEqual([]);
    });

    it('lists only the documents among a finished answer\'s files', () => {
        expect(savedDocuments(['/a/plan.md', '/a/photo.png', '/a/n.txt'])).toEqual([
            { path: '/a/plan.md', status: 'ready' },
            { path: '/a/n.txt', status: 'ready' },
        ]);
    });
});

describe('followsEnd', () => {
    it('follows within 40 pt of the end and stops past it, then follows again when scrolled back', () => {
        expect(followsEnd(1000, 560, 400)).toBe(true);
        expect(followsEnd(1000, 559, 400)).toBe(false);
        expect(followsEnd(1000, 600, 400)).toBe(true);
    });
});
