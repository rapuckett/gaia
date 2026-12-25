// Copyright(C) 2026 Advanced Micro Devices, Inc. All rights reserved.
// SPDX-License-Identifier: MIT

import { LOCALES, translateBare, type MessageKey, type Params } from '@webui/i18n/registry';
import { documentName } from '@webui/utils/documentPath.core';

import type { StreamEvent } from '@/api/client.types';

import { SAMPLE_TEXTS, type SampleText } from './sample';
import { CHECKLIST_FILE, CREW_FILE, CREW_LIST, LEASES, NOTES_FILE, TRAIL_FILES } from './sample/files';

/** Wording in the language the app shows now. */
export type SayNow = (key: MessageKey, params?: Params) => string;

/** What one sample question sets off. */
export interface Script {
    /** The name a new chat gets from it. */
    title: string;
    /** What GAIA does before it answers. */
    events: StreamEvent[];
    /** Unset for a file: how the save ended is the answer. */
    answer?: string;
    write?: { path: string; content: string };
    /** Documents the answer read. */
    documents?: string[];
}

const RECIPE: MessageKey = 'cards.try.recipePrompt';

/** The samples that are chats of their own. */
export type ChatSample = 'garden' | 'lease' | 'trail' | 'crew' | 'notes' | 'deck' | 'dinner' | 'bike';
export type SampleId = ChatSample | 'bread' | 'saveChecklist' | 'saveNotes';

function askOf(id: SampleId, text: SampleText, locale: string): string {
    if (id === 'saveChecklist' || id === 'saveNotes') return text[id];
    return id === 'bread' ? translateBare(locale, RECIPE) : text[id].ask;
}

const IDS: readonly SampleId[] = ['garden', 'lease', 'trail', 'crew', 'notes', 'deck', 'dinner', 'bike', 'bread', 'saveChecklist', 'saveNotes'];

const plain = (text: string) =>
    text
        .normalize('NFKC')
        .replace(/[\u200e\u200f\u2066-\u2069]/g, '')
        .replace(/[\s.?!¿¡؟]+/g, ' ')
        .trim()
        .toLowerCase();

/** The sample question `message` asks, in whichever language it was offered. */
export function sampleAsked(message: string): SampleId | undefined {
    const asked = plain(message);
    return IDS.find((id) => LOCALES.some(({ meta }) => plain(askOf(id, SAMPLE_TEXTS[meta.code]!, meta.code)) === asked));
}

export function scriptFor(id: SampleId, text: SampleText, say: SayNow): Script {
    const labelled = (tool: string, state: 'active' | 'done', detail: string) =>
        say('live.toolAction', { action: say(`tool.${tool}.${state}` as MessageKey), detail });
    const call = (tool: string, detail: string, args: Record<string, unknown>, result: Partial<StreamEvent>): StreamEvent[] => [
        { type: 'tool_start', tool, narration: labelled(tool, 'active', detail) },
        { type: 'tool_args', tool, args },
        { type: 'tool_result', tool, success: true, narration: labelled(tool, 'done', detail), ...result },
        { type: 'tool_end', tool, success: true },
    ];
    switch (id) {
        case 'lease':
            return {
                ...text.lease,
                documents: LEASES.map((l) => l.id),
                events: call('query_documents', 'pets, cats, deposit, fee', { query: 'pets cats allowed deposit fee' }, {
                    title: LEASES.map((l) => l.name).join(', '),
                    result_data: {
                        type: 'search_results',
                        count: LEASES.length,
                        source_files: LEASES.map((l) => l.name),
                        chunks: LEASES.map((l, i) => {
                            const content = l.pages[1]!.join('\n');
                            return { id: i + 1, source: l.name, page: 2, score: 0.9, preview: l.pages[1]![1]!, content };
                        }),
                    },
                }),
            };
        case 'trail':
            return {
                ...text.trail,
                events: [
                    { type: 'plan', steps: [...text.trail.stages], current_step: 0 },
                    ...Object.entries(TRAIL_FILES).flatMap(([name, content]) => call('read_file', name, { file_path: name }, { summary: content.trim() })),
                ],
            };
        case 'crew':
            return { title: text.crew.title, events: [], write: { path: CREW_FILE, content: CREW_LIST } };
        case 'saveChecklist':
            return { title: text.garden.title, events: [], write: { path: CHECKLIST_FILE, content: text.checklistFile } };
        case 'saveNotes':
            return { title: text.notes.title, events: [], write: { path: NOTES_FILE, content: text.notesFile } };
        default:
            return { title: text[id].title, answer: text[id].answer, events: [] };
    }
}

export function writeStart(path: string, content: string, say: SayNow): StreamEvent[] {
    const tool = 'write_file';
    return [
        { type: 'tool_start', tool, narration: say('live.toolAction', { action: say('tool.write_file.active'), detail: documentName(path) }) },
        { type: 'tool_args', tool, args: { file_path: path, content } },
    ];
}
