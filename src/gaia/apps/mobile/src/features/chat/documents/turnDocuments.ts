// Copyright(C) 2026 Advanced Micro Devices, Inc. All rights reserved.
// SPDX-License-Identifier: MIT

import type { StreamEvent } from '@/api/client.types';
import { denial } from '@webui/utils/toolEvents.core';
import { isDocumentPath, samePath, WRITES_FILES } from '@webui/utils/documentPath.core';

/** A document a turn has touched, for the cards under its answer. */
export interface TurnDocument {
    path: string;
    status: 'writing' | 'ready' | 'stopped' | 'declined';
}

/** The document GAIA is writing now, with its text so far; `stopped` once its call failed or the turn ended first, `declined` when the user said no to the write. */
export interface DocumentDraft {
    path: string;
    text: string;
    status: 'writing' | 'stopped' | 'declined';
}

export interface TurnDocuments {
    cards: readonly TurnDocument[];
    draft: DocumentDraft | null;
    /** Successful tool calls that may have put a document on disk; a new one means the chat's documents are worth listing again. */
    writes: number;
}

function setCard(cards: TurnDocument[], path: string, status: TurnDocument['status']): TurnDocument[] {
    const known = cards.find((c) => samePath(c.path, path));
    // A document already on disk stays ready however a later call on it ends.
    const next = known?.status === 'ready' && status !== 'writing' ? known : { path: known?.path ?? path, status };
    return [...cards.filter((c) => c !== known), next];
}

/** What a turn's events say about documents, folded as the web document pane folds them; `live` false ends a draft still being written. */
export function turnDocuments(events: readonly StreamEvent[], live: boolean): TurnDocuments {
    let cards: TurnDocument[] = [];
    let draft = null as DocumentDraft | null;
    let writes = 0;
    let lastTool = '';
    for (const event of events) {
        if (event.type === 'draft') {
            if (isDocumentPath(event.target) && typeof event.text === 'string' && event.text.trim()) {
                draft = { path: event.target, text: event.text, status: 'writing' };
                cards = setCard(cards, event.target, 'writing');
            }
        } else if (event.type === 'tool_start') {
            lastTool = event.tool ?? '';
        } else if (event.type === 'tool_result') {
            const tool = event.tool ?? lastTool;
            const failed = event.success === false;
            if (draft?.status === 'writing') {
                const ended = denial(event) === 'declined' ? 'declined' : 'stopped';
                cards = setCard(cards, draft.path, failed ? ended : 'ready');
                draft = failed ? { ...draft, status: ended } : null;
            }
            if (!failed && WRITES_FILES.test(tool)) writes++;
        }
    }
    if (!live && draft?.status === 'writing') {
        cards = setCard(cards, draft.path, 'stopped');
        draft = { ...draft, status: 'stopped' };
    }
    return { cards, draft, writes };
}

/** The cards of a finished answer: the documents among the files it wrote, all on disk. */
export function savedDocuments(files: readonly string[] | undefined): TurnDocument[] {
    return (files ?? []).filter(isDocumentPath).map((path) => ({ path, status: 'ready' as const }));
}

/** Within this far of the end, a document being written keeps following it; further up, the reader is reading. */
export const FOLLOW_SLACK = 40;

/** Whether a scroll position still follows the end of the text. */
export function followsEnd(contentHeight: number, offset: number, viewportHeight: number): boolean {
    return contentHeight - offset - viewportHeight <= FOLLOW_SLACK;
}
