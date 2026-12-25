// Copyright(C) 2026 Advanced Micro Devices, Inc. All rights reserved.
// SPDX-License-Identifier: MIT

import { documentName } from '@webui/utils/documentPath.core';
import { formatSize } from '@webui/utils/format';

import type { BrowseResponse, DocumentContent, DocumentItem, DocumentResponse, FilePreviewResponse, GaiaClient } from '@/api/client.types';
import { GaiaApiError } from '@/api/errors';

import { CREW_FILE, CREW_LIST, DOCUMENTS, GARDEN_FOLDER, LEASES, pdfBytes, TRAIL_FILES } from './sample/files';

interface DemoFile {
    path: string;
    content: string;
    version: number;
    modified: number;
    /** The chat and answer that wrote it; no answer yet while its turn runs, and unset for a file that was there from the start. */
    chat?: { sessionId: string; messageId: number | null };
}

const DAY_MS = 86_400_000;

const extensionOf = (name: string) => (name.includes('.') ? name.slice(name.lastIndexOf('.')).toLowerCase() : '');
const folderOf = (path: string) => path.slice(0, path.lastIndexOf('/'));
/** The top of the sample PC, where the file browser's first crumb leads. */
const ROOT = folderOf(DOCUMENTS);
const gone = () => new GaiaApiError(404, 'This file is no longer in the demo.', undefined, undefined, { message: 'This file is no longer in the demo.', status: 'gone' });

/** The sample PC's files and its document library, in memory. */
export class DemoFiles {
    private readonly files = new Map<string, DemoFile>();
    private documents: DocumentResponse[];

    constructor(private readonly now: number) {
        const add = (path: string, content: string) => this.files.set(path, { path, content, version: 1, modified: now - DAY_MS });
        for (const [name, content] of Object.entries(TRAIL_FILES)) add(`${DOCUMENTS}/${name}`, content);
        add(CREW_FILE, CREW_LIST);
        this.documents = LEASES.map(({ id, name, pages }) => ({
            id,
            filename: name,
            filepath: `${DOCUMENTS}/${name}`,
            file_size: pdfBytes(pages).length,
            chunk_count: pages.length,
            indexed_at: new Date(now - DAY_MS).toISOString(),
            indexing_status: 'complete',
            sessions_using: 1,
        }));
    }

    write(path: string, content: string, chat: DemoFile['chat']): void {
        this.files.set(path, { path, content, version: (this.files.get(path)?.version ?? 0) + 1, modified: Date.now(), chat });
    }

    /** Says which answer wrote a file. */
    claim(path: string, chat: NonNullable<DemoFile['chat']>): void {
        const file = this.files.get(path);
        if (file) this.files.set(path, { ...file, chat });
    }

    private find(path: string): DemoFile {
        const file = this.files.get(path);
        if (!file) throw gone();
        return file;
    }

    private writtenIn(sessionId: string): DocumentItem[] {
        return [...this.files.values()]
            .filter((f) => f.chat?.sessionId === sessionId)
            .map((f) => ({
                path: f.path,
                name: documentName(f.path),
                kind: extensionOf(f.path) === '.md' ? 'markdown' : 'text',
                message_id: f.chat!.messageId,
                change: 'created',
                created_at: new Date(f.modified).toISOString(),
            }));
    }

    private read(path: string): DocumentContent {
        const f = this.find(path);
        return {
            path,
            name: documentName(path),
            kind: extensionOf(path) === '.md' ? 'markdown' : 'text',
            content: f.content,
            version: String(f.version),
            size: f.content.length,
            modified: f.modified / 1000,
            read_only_reason: null,
        };
    }

    private preview(path: string): FilePreviewResponse {
        const name = documentName(path);
        const base = { name, path, extension: extensionOf(name), encoding: 'utf-8' };
        const doc = this.documents.find((d) => d.filepath === path);
        if (doc) return { ...base, is_text: false, size: doc.file_size, size_display: formatSize(doc.file_size), modified: doc.indexed_at };
        const f = this.find(path);
        const lines = f.content.replace(/\n$/, '').split('\n');
        return {
            ...base,
            is_text: true,
            size: f.content.length,
            size_display: formatSize(f.content.length),
            modified: new Date(f.modified).toISOString(),
            preview_lines: lines,
            total_lines: lines.length,
        };
    }

    private document(docId: string): DocumentResponse {
        const found = this.documents.find((d) => d.id === docId);
        if (!found) throw gone();
        return found;
    }

    /** Adds a sample file to the library, as indexing it on a PC would. */
    private index(path: string): DocumentResponse {
        const known = this.documents.find((d) => d.filepath === path);
        if (known) return known;
        const lease = LEASES.find((l) => `${DOCUMENTS}/${l.name}` === path);
        const doc: DocumentResponse = {
            id: lease?.id ?? `demo-doc-${path}`,
            filename: documentName(path),
            filepath: path,
            file_size: lease ? pdfBytes(lease.pages).length : this.find(path).content.length,
            chunk_count: lease?.pages.length ?? 1,
            indexed_at: new Date().toISOString(),
            indexing_status: 'complete',
            sessions_using: 0,
        };
        this.documents = [...this.documents, doc];
        return doc;
    }

    /** Every sample file, whether or not the library has it. */
    private entries() {
        const at = new Date(this.now - DAY_MS).toISOString();
        const leases = LEASES.map((l) => ({ path: `${DOCUMENTS}/${l.name}`, size: pdfBytes(l.pages).length, modified: at }));
        const texts = [...this.files.values()].map((f) => ({ path: f.path, size: f.content.length, modified: new Date(f.modified).toISOString() }));
        return [...leases, ...texts].map((f) => ({ ...f, name: documentName(f.path), type: 'file' as const, extension: extensionOf(f.path) }));
    }

    private browse(asked: string): BrowseResponse {
        // The file browser's crumbs put a slash before the first folder.
        const path = asked.replace(/^\/~/, '~');
        const inside: Record<string, string[]> = { [ROOT]: [DOCUMENTS], [DOCUMENTS]: [GARDEN_FOLDER], [GARDEN_FOLDER]: [] };
        const folders = inside[path];
        if (!folders) throw gone();
        return {
            current_path: path,
            parent_path: path === ROOT ? null : folderOf(path),
            entries: [
                ...folders.map((folder) => ({ name: documentName(folder), path: folder, type: 'folder' as const, size: 0, extension: null, modified: null })),
                ...this.entries().filter((f) => folderOf(f.path) === path),
            ],
            quick_links: [{ name: 'Documents', path: DOCUMENTS, icon: 'documents' }],
        };
    }

    methods() {
        return {
            listDocuments: async () => ({
                documents: this.documents.map((d) => ({ ...d })),
                total: this.documents.length,
                total_chunks: this.documents.reduce((n, d) => n + d.chunk_count, 0),
                total_size_bytes: this.documents.reduce((n, d) => n + d.file_size, 0),
            }),
            getDocumentBytes: async (docId) => {
                const lease = LEASES.find((l) => l.id === docId);
                if (!lease || !this.documents.some((d) => d.id === docId)) throw gone();
                return pdfBytes(lease.pages);
            },
            deleteDocument: async (docId) => {
                this.document(docId);
                this.documents = this.documents.filter((d) => d.id !== docId);
                return { deleted: true };
            },
            reindexDocument: async (docId) => ({ ...this.document(docId) }),
            getDocumentStatus: async (docId) => {
                const { id, chunk_count } = this.document(docId);
                return { id, indexing_status: 'complete', chunk_count, is_active: false, progress: null };
            },
            uploadDocumentByPath: async (path) => ({ ...this.index(path) }),
            browseFiles: async (_sessionId, path) => this.browse(path ?? DOCUMENTS),
            searchFiles: async (_sessionId, query, fileTypes, limit) => {
                const wanted = fileTypes?.split(',').map((e) => e.trim().replace(/^\*?\.?/, '.').toLowerCase());
                const found = this.entries().filter((f) => f.name.toLowerCase().includes(query.trim().toLowerCase()) && (!wanted || wanted.includes(f.extension)));
                return {
                    query,
                    results: found.slice(0, limit).map((f) => ({ ...f, directory: folderOf(f.path), size_display: formatSize(f.size) })),
                    total: found.length,
                };
            },
            getFilePreview: async (path) => this.preview(path),
            getFileStatus: async (paths) => ({
                files: paths.map((path) => ({ path, exists: this.files.has(path) || this.documents.some((d) => d.filepath === path) })),
            }),
            listArtifacts: async (sessionId) => ({ session_id: sessionId, items: this.writtenIn(sessionId) }),
            readArtifact: async (_sessionId, path) => this.read(path),
            // Nothing outside the demo changes its files, so there is nothing to watch for.
            async *watchArtifact() {},
            saveArtifact: async (_sessionId, path, content) => {
                this.write(path, content, this.find(path).chat);
                const { version, size, modified } = this.read(path);
                return { path, version, size, modified };
            },
        } satisfies Partial<GaiaClient>;
    }
}
