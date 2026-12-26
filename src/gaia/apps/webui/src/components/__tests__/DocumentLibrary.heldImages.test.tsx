// Copyright(C) 2026 Advanced Micro Devices, Inc. All rights reserved.
// SPDX-License-Identifier: MIT

import { act, fireEvent, render, screen, waitFor } from '@testing-library/react';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import { translator } from '../../i18n/translator';
import { stripIsolates } from '../../i18n/registry';
import { DocumentLibrary } from '../DocumentLibrary';
import { useChatStore } from '../../stores/chatStore';
import * as api from '../../services/api';
import type { Document, ImagesHeld } from '../../types';
import { heldImagesAction, heldImagesText } from '../../utils/heldImages';

vi.mock('../../services/api');
vi.mock('../../stores/modelNeededStore', () => ({ ensureModel: vi.fn(async () => true) }));

const mockedApi = vi.mocked(api);

const FIREWORKS = { reader: 'fireworks', provider: 'Fireworks AI' };
const AMD = { reader: 'amd', provider: 'AMD AI Developer Program' };

const doc = (held: ImagesHeld | null): Document => {
    const unread = held?.state.endsWith('unread') && held.state.startsWith('added');
    return {
        id: 'd1', filename: 'contract.pdf', filepath: '/tmp/contract.pdf', file_size: 1024,
        chunk_count: unread ? 0 : 4, indexed_at: new Date().toISOString(), last_accessed_at: null, sessions_using: 0,
        indexing_status: unread ? 'failed' : 'complete',
        error_kind: unread ? 'images_withheld' : null,
        last_error: unread ? 'internal reason' : null,
        images_held: held,
    };
};

const library = (d: Document) => ({ documents: [d], total: 1, total_size_bytes: 1024, total_chunks: d.chunk_count });

beforeEach(() => {
    vi.clearAllMocks();
    useChatStore.setState({ currentSessionId: null, sessions: [], showDocLibrary: true, draftDocumentIds: [], documents: [] });
});

const SENTENCES: [ImagesHeld['state'], string, string][] = [
    ['changed', 'Changed on your PC. GAIA read the new text, but not its images and scanned pages, because they would go to Fireworks AI.', 'Read again'],
    ['added', "GAIA read the text, but not the images and scanned pages. They would go to Fireworks AI, which you haven't agreed to.", 'Send to Fireworks AI'],
    ['added_unread', "GAIA didn't read this file. Its images would go to Fireworks AI, which you haven't agreed to.", 'Send to Fireworks AI'],
    ['changed_unread', "Changed on your PC. GAIA hasn't read the new version, because it would go to Fireworks AI.", 'Read again'],
];

describe('a document whose images wait', () => {
    it.each(SENTENCES)('%s: says why, and the button agrees to that provider only', async (state, sentence, action) => {
        mockedApi.listDocuments.mockResolvedValue(library(doc({ state, ...FIREWORKS })));
        mockedApi.reindexDocument.mockResolvedValue(doc(null));
        render(<DocumentLibrary />);

        expect(await screen.findByText(sentence)).toBeInTheDocument();
        expect(screen.queryByText('internal reason')).toBeNull();
        expect(screen.queryByText(/couldn't be read/)).toBeNull();
        fireEvent.click(screen.getByRole('button', { name: `${action}: contract.pdf` }));

        await waitFor(() => expect(mockedApi.reindexDocument).toHaveBeenCalledWith('d1', 'fireworks'));
    });

    it('names the new provider in both places when the reader changed, after sending nothing', async () => {
        mockedApi.listDocuments.mockResolvedValueOnce(library(doc({ state: 'added', ...FIREWORKS })));
        render(<DocumentLibrary />);
        const button = await screen.findByRole('button', { name: 'Send to Fireworks AI: contract.pdf' });
        let answer: (d: Document) => void = () => {};
        mockedApi.reindexDocument.mockReturnValue(new Promise((resolve) => { answer = resolve; }));
        mockedApi.listDocuments.mockResolvedValue(library(doc({ state: 'added', ...AMD })));

        fireEvent.click(button);
        expect(button).toBeDisabled();
        expect(button).toHaveTextContent('Reading…');
        await act(async () => answer(doc({ state: 'added', ...AMD })));

        expect(await screen.findByText(/They would go to AMD AI Developer Program/)).toBeInTheDocument();
        expect(screen.getByRole('button', { name: 'Send to AMD AI Developer Program: contract.pdf' })).toBeEnabled();
        expect(screen.queryByText(/Fireworks/)).toBeNull();
    });
});

describe('the wording', () => {
    const states = SENTENCES.map(([state]) => state);

    it('says "a cloud provider" in every language when the provider has no name', () => {
        const some = { en: 'a cloud provider', de: 'einen Cloud-Anbieter', 'es-419': 'un proveedor en la nube', 'pt-BR': 'um provedor de nuvem', ar: 'مزوّد سحابي' };
        for (const [locale, name] of Object.entries(some)) {
            for (const state of states) {
                const text = heldImagesText({ state, reader: 'unknown', provider: null }, translator(locale));
                expect(text).toContain(name);
                expect(text).not.toContain('{');
            }
        }
        expect(heldImagesAction({ state: 'added', reader: 'unknown', provider: null }, translator('de'))).toContain('An einen Cloud-Anbieter senden');
    });

    it('isolates the provider name in Arabic', () => {
        const text = heldImagesText({ state: 'added', ...FIREWORKS }, translator('ar'));
        expect(text).toContain('\u2068Fireworks AI\u2069');
        expect(stripIsolates(text)).toContain('ستُرسَل إلى Fireworks AI، ولم توافق على ذلك.');
    });
});
