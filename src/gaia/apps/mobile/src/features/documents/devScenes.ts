// Copyright(C) 2026 Advanced Micro Devices, Inc. All rights reserved.
// SPDX-License-Identifier: MIT

import type { DocumentListResponse, PreflightReport } from '@/api/client.types';
import { GaiaApiError, GaiaError, GaiaNetworkError, GaiaUploadUnsupportedError } from '@/api/errors';
import { createFakeClient, harnessIn, type FakeClientData } from '@/api/fake';

import type { Document } from '@webui/types';
import { INDEX_FAILURE_AWAY } from '@webui/utils/documentFailure';
import { unsupportedTypeMessage } from '@webui/utils/uploadErrors.core';

import type { LibraryStart } from './DocumentsScreen';

type LibraryDoc = DocumentListResponse['documents'][number];

/** A library state: the chat it opens from (none is the next-chat library), the fake PC's answers, and any transient state to open in. */
export interface DocumentsScene {
    chat: boolean;
    data: FakeClientData;
    start?: LibraryStart;
    /** The library read fails with this message. */
    loadError?: string;
    /** A removal that never finishes, so the row stays hidden behind its Undo notice. */
    holdRemoval?: boolean;
}

const CHAT_ID = 'chat-1';
const ago = (minutes: number) => new Date(Date.now() - minutes * 60_000).toISOString();

const doc = (id: string, filename: string, file_size: number, over: Partial<LibraryDoc> = {}): LibraryDoc => ({
    id, filename, filepath: `/Users/Shared/GAIA demo/Documents/${filename}`, file_size, chunk_count: 12, indexed_at: ago(25), indexing_status: 'complete', ...over,
});

const BOARD = doc('d1', 'q3-board-deck.pdf', 481_000, { indexed_at: ago(5), sessions_using: 3 });
const BUDGET = doc('d2', 'budget-2026.xlsx', 92_160, { indexed_at: ago(26 * 60), sessions_using: 1 });
const NOTES = doc('d3', 'meeting-notes.md', 3_400, { indexed_at: ago(3 * 24 * 60), sessions_using: 2 });
const PLAN = doc('d4', 'roadmap.docx', 1_250_000, { indexed_at: ago(40) });

const MIXED = [BOARD, BUDGET, NOTES, PLAN, doc('d5', 'server.py', 18_200, { indexed_at: ago(9 * 24 * 60), sessions_using: 1 }), doc('d6', 'handbook.txt', 2_800_000, { indexed_at: ago(2) })];

const CLOCK = Date.now();
const NO_ANSWER = new GaiaNetworkError('https://pc.local', new Error('timed out'));

const INDEXING = [
    doc('i1', 'annual-report-2025.pdf', 18_400_000, { indexing_status: 'indexing', indexed_at: undefined }),
    doc('i2', 'supplier-contracts.pdf', 6_200_000, { indexing_status: 'indexing', indexed_at: undefined }),
    doc('i3', 'pricing.csv', 410_000, { indexing_status: 'pending', indexed_at: undefined }),
    BOARD,
];

const FAILED = [
    doc('f1', 'scan-0042.pdf', 3_100_000, { indexing_status: 'failed', error_kind: 'corrupted', last_error: 'RAG indexing failed for scan-0042.pdf: the file is damaged', indexed_at: undefined }),
    doc('f2', 'locked-report.pdf', 910_000, { indexing_status: 'failed', error_kind: 'encrypted', last_error: 'RAG indexing failed for locked-report.pdf: the file is password protected', indexed_at: undefined }),
    doc('f3', 'notes-final.docx', 195, { indexing_status: 'failed', error_kind: 'empty_file', last_error: 'RAG indexing failed for notes-final.docx: the file is empty', indexed_at: undefined }),
    doc('f4', 'contracts.pdf', 22_000_000, { indexing_status: 'failed', error_kind: null, last_error: 'RAG indexing failed for contracts.pdf: embedding service timed out\nTraceback (most recent call last):\n  File "rag/sdk.py", line 212, in index\nTimeoutError: no answer from the embedder after 120 s', indexed_at: undefined }),
    doc('f5', 'mystery.bin', 4_000, { indexing_status: 'failed', error_kind: null, last_error: null, indexed_at: undefined }),
    doc('c1', 'draft-v2.pdf', 740_000, { indexing_status: 'cancelled', indexed_at: undefined }),
    doc('m1', 'old-invoice.pdf', 120_000, { indexing_status: 'missing', indexed_at: undefined }),
    BOARD,
];

// What a paired phone gets from the PC: the stand-in sentence, never the real error.
const AWAY_FAILED = [
    doc('a1', 'scan-0042.pdf', 3_100_000, { indexing_status: 'failed', error_kind: 'corrupted', last_error: INDEX_FAILURE_AWAY, indexed_at: undefined }),
    doc('a2', 'contracts.pdf', 22_000_000, { indexing_status: 'failed', error_kind: null, last_error: INDEX_FAILURE_AWAY, indexed_at: undefined }),
    BOARD,
];

const WAITING = [
    doc('w1', 'supplier-contracts.pdf', 6_200_000, { filepath: '/Users/Shared/Documents/supplier-contracts.pdf', indexing_status: 'failed', error_kind: 'model_server_down', last_error: 'RAG indexing failed for supplier-contracts.pdf: connection refused by the model server', indexed_at: undefined }),
    FAILED[0]!,
    BOARD,
];

const FIREWORKS = { reader: 'fireworks', provider: 'Fireworks AI' };
const HELD = [
    doc('h1', 'lease-agreement.pdf', 740_000, { images_held: { state: 'changed', ...FIREWORKS } }),
    doc('h2', 'site-survey.pdf', 2_100_000, { images_held: { state: 'added', ...FIREWORKS } }),
    doc('h3', 'receipt.png', 380_000, { indexing_status: 'failed', chunk_count: 0, error_kind: 'images_withheld', last_error: INDEX_FAILURE_AWAY, indexed_at: undefined, images_held: { state: 'added_unread', ...FIREWORKS } }),
    doc('h4', 'floor-plan.png', 610_000, { images_held: { state: 'changed_unread', ...FIREWORKS } }),
];

const HERE = { state: 'changed', reader: 'this_pc', provider: null } as const;
const HELD_HERE = [
    doc('h5', 'minutes.pdf', 740_000, { images_held: HERE }),
    doc('h6', 'site-survey.pdf', 2_100_000, { images_held: { ...HERE, reads_soon: true } }),
];

const HELD_FAILED = [
    doc('h7', 'site-survey.pdf', 2_100_000, { images_held: { state: 'added', reader: 'this_pc', provider: null, failed: true } }),
    doc('h8', 'lease-agreement.pdf', 740_000, { images_held: { state: 'added', ...FIREWORKS, failed: true, agreed: true } }),
    doc('h9', 'floor-plan.pdf', 610_000, { images_held: { state: 'added', ...FIREWORKS, failed: true } }),
];

const LONG = Array.from({ length: 24 }, (_, i) => doc(`l${i}`, i % 5 === 0 ? `quarterly-financial-review-for-the-board-of-directors-draft-${i}.pdf` : `document-${i + 1}.${['pdf', 'txt', 'md', 'xlsx'][i % 4]}`, 40_000 + i * 173_000, { indexed_at: ago(10 + i * 90) }));

const CONTRACTS = [
    doc('k1', 'supplier-msa.pdf', 2_400_000, { filepath: '/Users/Shared/GAIA demo/Documents/Contracts/supplier-msa.pdf', indexed_at: ago(0) }),
    doc('k2', 'nda-acme.docx', 88_000, { filepath: '/Users/Shared/GAIA demo/Documents/Contracts/nda-acme.docx', indexed_at: ago(0) }),
    doc('k3', 'renewals.xlsx', 61_000, { filepath: '/Users/Shared/GAIA demo/Documents/Contracts/renewals.xlsx', indexed_at: ago(0) }),
];

const folderResult = (documents: LibraryDoc[], over: { skipped?: number; skipped_images?: number; errors?: string[] } = {}) => {
    const { skipped = 0, skipped_images = 0, errors = [] } = over;
    return { indexed: documents.length, failed: errors.length, skipped, skipped_images, documents: documents as Document[], errors };
};

// What a PC says to a phone asking for a path outside the chat's folders.
const AWAY = 'Away from the PC, GAIA shows files only from the folders a chat was given. Keychains isn’t in this chat’s folders.';

const library = (documents: LibraryDoc[]): DocumentListResponse => ({
    documents, total: documents.length, total_chunks: documents.length * 12, total_size_bytes: documents.reduce((n, d) => n + d.file_size, 0),
});

const session = (document_ids: string[]) => ({
    id: CHAT_ID, title: 'Board prep', created_at: ago(120), updated_at: ago(5), model: '', system_prompt: null, message_count: 4, document_ids,
});

const COMMON: FakeClientData = {
    sessions: [session([])],
    documents: library([]),
    preflight: { os: 'mac-arm64', detected_platform: 'mac-arm64', ram_gb: 32, disk_free_gb: 200, npu_detected: false, gpu_name: null, gpu_vram_gb: null, lemonade_running: true, compatible: true } as PreflightReport,
};

const scene = (over: Partial<DocumentsScene> & { docs?: LibraryDoc[]; attached?: string[]; data?: FakeClientData }): DocumentsScene => {
    const { docs = [], attached = [], data, ...rest } = over;
    return { chat: true, ...rest, data: { ...COMMON, sessions: [session(attached)], documents: library(docs), ...data } };
};

const PROGRESS: NonNullable<FakeClientData['documentStatuses']> = {
    i2: { indexing_status: 'indexing', chunk_count: 0, is_active: true, progress: { phase: 'embedding', done: 310, total: 800 } },
    i3: { indexing_status: 'pending', chunk_count: 0, is_active: true, progress: { phase: 'reading', done: 7, total: null } },
};

// i1 reports no progress yet, so its row shows the Indexing label and the elapsed time.
const SEEDED_CLOCK = { now: CLOCK, startedAt: { i1: CLOCK - 83_000, i2: CLOCK - 205_000, i3: CLOCK - 12_000 } };

export const DOCUMENTS_SCENES: Record<string, DocumentsScene> = {
    empty: scene({}),
    'empty-next-chat': scene({ chat: false }),
    library: scene({ docs: MIXED }),
    // DOC-43: Document search is off under Settings › Features, so nothing can be added or attached.
    'library-off-in-features': scene({ docs: MIXED, data: { harness: harnessIn('light') } }),
    // DOC-42: in this chat, in this chat and others, in n chats, in none.
    usage: scene({ docs: MIXED, attached: ['d1', 'd2'] }),
    'usage-filter-none': scene({ docs: MIXED, attached: ['d1', 'd2'], start: { filter: 'zzz' } }),
    'library-next-chat': scene({ chat: false, docs: MIXED }),
    'next-chat-chosen': scene({ docs: MIXED, start: { target: 'next' } }),
    attached: scene({ docs: MIXED, attached: ['d1', 'd2'], start: { note: { key: 'docs.attached', params: { name: 'q3-board-deck.pdf', chat: '“Board prep”' } } } }),
    indexing: scene({ docs: INDEXING, data: { documentStatuses: PROGRESS }, start: { indexing: SEEDED_CLOCK } }),
    failed: scene({ docs: FAILED }),
    // A paired phone: a damaged file (F-damaged) and a file with no kind, both with the PC's stand-in sentence as their error.
    'failed-away': scene({ docs: AWAY_FAILED }),
    // DOC-41: one document waiting on the model server, one that can't be read, one indexed.
    waiting: scene({ docs: WAITING }),
    // Images waiting for a yes to the provider that would read them, in each of the four states.
    held: scene({ docs: HELD }),
    'held-here': scene({ docs: HELD_HERE }),
    'held-failed': scene({ docs: HELD_FAILED }),
    'held-added': scene({ docs: HELD.slice(1, 2) }),
    // Cancelled and File missing at the top, which the long `failed` list pushes below the first screen.
    'failed-more': scene({ docs: [FAILED[5]!, FAILED[6]!, FAILED[4]!, BOARD] }),
    long: scene({ docs: LONG }),
    'remove-undo': scene({ docs: MIXED, start: { removing: 'd2' }, holdRemoval: true }),
    'remove-failed': scene({ docs: MIXED, start: { error: { key: 'docs.deleteFailed', params: { name: 'budget-2026.xlsx' }, cause: NO_ANSWER } } }),
    'cancel-failed': scene({ docs: INDEXING, data: { documentStatuses: PROGRESS }, start: { indexing: SEEDED_CLOCK, error: { key: 'docs.cancelFailed', params: { name: 'annual-report-2025.pdf' }, cause: NO_ANSWER } } }),
    'load-failed': scene({ loadError: 'The PC didn’t answer.' }),
    'adding-file': scene({ docs: MIXED, start: { add: { kind: 'busy', name: 'supplier-contracts.pdf' } } }),
    'added-file': scene({ docs: MIXED, start: { add: { kind: 'done', message: { key: 'docs.attached', params: { name: 'supplier-contracts.pdf', chat: '“Board prep”' } } } } }),
    'added-for-next-chat': scene({ chat: false, docs: MIXED, start: { add: { kind: 'done', message: { key: 'docs.willAttach', params: { name: 'supplier-contracts.pdf' } } } } }),
    'add-unreadable': scene({ docs: FAILED, start: { add: { kind: 'unreadable', message: { key: 'docs.notAdded', params: { name: 'scan-0042.pdf' } } } } }),
    'add-unsupported-type': scene({ docs: MIXED, start: { add: { kind: 'failed', upload: { filename: 'holiday.mov', error: unsupportedTypeMessage('holiday.mov') ?? '' } } } }),
    'add-too-large': scene({ docs: MIXED, start: { add: { kind: 'failed', upload: { filename: 'big-archive.pdf', status: 400, kind: 'too_large', error: { key: 'docs.tooLargeDetail', params: { max: '100' } } } } } }),
    'add-no-uploads': scene({ docs: MIXED, start: { add: { kind: 'unsupported', cause: new GaiaUploadUnsupportedError() } } }),
    'add-canceled': scene({ docs: MIXED, start: { add: { kind: 'canceled', added: [], left: ['scan-0042.pdf'] } } }),
    'add-canceled-partway': scene({ docs: MIXED, start: { add: { kind: 'canceled', added: ['supplier-contracts.pdf'], left: ['scan-0042.pdf', 'q4-forecast.xlsx'] } } }),
    'add-picker-failed': scene({ docs: MIXED, start: { add: { kind: 'picker', cause: new GaiaError('mobileApp.error.photosDenied') } } }),
    'path-empty': scene({ docs: MIXED }),
    'path-invalid': scene({
        docs: MIXED,
        start: { path: '/Users/Shared/GAIA demo/Documents/q4-forecst.xlsx', add: { kind: 'failed', upload: { filename: 'q4-forecst.xlsx', status: 404, error: { key: 'mobileApp.error.httpNoDetail', params: {} } } } },
    }),
    'path-refused': scene({
        docs: MIXED,
        start: { path: '/Users/Shared/GAIA demo/Library/Keychains', add: { kind: 'refused', cause: new GaiaApiError(403, AWAY, undefined, undefined, { code: 'not_in_chat_folders', name: 'Keychains' }) } },
    }),
    'path-adding': scene({ docs: MIXED, start: { path: '/Users/Shared/GAIA demo/Documents/q4-forecast.xlsx', add: { kind: 'busy', name: 'q4-forecast.xlsx' } } }),
    'folder-adding': scene({ docs: MIXED, start: { path: '/Users/Shared/GAIA demo/Documents/Contracts', add: { kind: 'busy', name: 'Contracts', folder: true } } }),
    'folder-indexed-one': scene({ docs: [CONTRACTS[0]!, ...MIXED], start: { add: { kind: 'folder', name: 'Contracts', result: folderResult([CONTRACTS[0]!]) } } }),
    'folder-indexed-other': scene({ docs: [...CONTRACTS, ...MIXED], start: { add: { kind: 'folder', name: 'Contracts', result: folderResult(CONTRACTS, { skipped: 2, skipped_images: 3 }) } } }),
    'folder-partial': scene({
        docs: [...CONTRACTS.slice(0, 2), FAILED[0]!, ...MIXED],
        start: { add: { kind: 'folder', name: 'Contracts', result: folderResult(CONTRACTS.slice(0, 2), { errors: ['scan-0042.pdf: the file is damaged'] }) } },
    }),
    'folder-partial-away': scene({
        docs: [...CONTRACTS.slice(0, 2), AWAY_FAILED[0]!, ...MIXED],
        start: {
            add: {
                kind: 'folder',
                name: 'Contracts',
                result: { ...folderResult(CONTRACTS.slice(0, 2), { errors: [`scan-0042.pdf: ${INDEX_FAILURE_AWAY}`] }), failures: [{ file: 'scan-0042.pdf', kind: 'corrupted' }] },
            },
        },
    }),
    // DOC-07: a photo the PC couldn't index and sent no kind for: the no-kind notice, no detail line.
    'add-photo-failed': scene({ docs: MIXED, start: { add: { kind: 'failed', upload: { filename: 'receipt.jpeg', status: 500, error: INDEX_FAILURE_AWAY } } } }),
    // DOC-07: the same photo with an error kind: the notice names the cause and points to its row.
    'add-photo-unreadable': scene({ docs: FAILED, start: { add: { kind: 'unreadable', message: { key: 'docs.notAdded', params: { name: 'receipt.jpeg' } } } } }),
    'folder-none': scene({ docs: MIXED, start: { add: { kind: 'folder', name: 'Photos', result: folderResult([], { skipped: 4, skipped_images: 12 }) } } }),
    // The PC answers with an error and its own text: a toast with our words only, and an add failure with the PC's text on its own line.
    'remove-failed-pc': scene({ docs: MIXED, start: { error: { key: 'docs.deleteFailed', params: { name: 'budget-2026.xlsx' }, cause: new GaiaApiError(500, 'disk is read-only') } } }),
    'add-failed-pc': scene({ docs: MIXED, start: { add: { kind: 'failed', upload: { filename: 'handbook.pdf', status: 500, error: 'The index could not be written: disk is read-only.' } } } }),
};

/** The library on a fake PC; a removal that never finishes and a library read that fails are overlaid on the fake. */
export function documentsSceneClient(found: DocumentsScene) {
    const client = createFakeClient(found.data);
    if (found.loadError) {
        const message = found.loadError;
        client.listDocuments = async () => {
            throw new GaiaApiError(500, message);
        };
    }
    if (found.holdRemoval) client.deleteDocument = () => new Promise<never>(() => undefined);
    return client;
}

export const DOCUMENTS_SCENE_CHAT_ID = CHAT_ID;
