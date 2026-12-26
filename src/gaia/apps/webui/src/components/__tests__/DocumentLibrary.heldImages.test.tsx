// Copyright(C) 2026 Advanced Micro Devices, Inc. All rights reserved.
// SPDX-License-Identifier: MIT

import { act, fireEvent, render, screen, waitFor, within } from '@testing-library/react';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import { translator } from '../../i18n/translator';
import { stripIsolates } from '../../i18n/registry';
import { DocumentLibrary } from '../DocumentLibrary';
import { LiveAnnouncer } from '../LiveAnnouncer';
import { useChatStore } from '../../stores/chatStore';
import * as api from '../../services/api';
import type { Document, ImagesHeld } from '../../types';
import { heldImagesText, openVisionSettingText } from '../../utils/heldImages';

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
    useChatStore.setState({ currentSessionId: null, sessions: [], showDocLibrary: true, draftDocumentIds: [], documents: [], settingsSection: null, settingsJump: null });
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
        const next = screen.getByRole('button', { name: 'Send to AMD AI Developer Program: contract.pdf' });
        await waitFor(() => expect(next).toBeEnabled());
        expect(screen.queryByText(/Fireworks/)).toBeNull();
    });

    it('takes no click for a moment after the provider changed under the button', async () => {
        const list = (reader: typeof FIREWORKS) => useChatStore.setState({ documents: [doc({ state: 'changed', ...reader })] });
        mockedApi.listDocuments.mockResolvedValue(library(doc({ state: 'changed', ...FIREWORKS })));
        mockedApi.reindexDocument.mockResolvedValue(doc(null));
        render(<DocumentLibrary />);
        const button = await screen.findByRole('button', { name: 'Read again: contract.pdf' });
        expect(button).toBeEnabled();

        vi.useFakeTimers();
        try {
            act(() => list(AMD));
            expect(screen.getByText(/because they would go to AMD AI Developer Program/)).toBeInTheDocument();
            const next = screen.getByRole('button', { name: 'Read again: contract.pdf' });
            expect(next).toBeDisabled();
            fireEvent.click(next);
            expect(mockedApi.reindexDocument).not.toHaveBeenCalled();

            act(() => { vi.advanceTimersByTime(600); });
            expect(next).toBeEnabled();
        } finally {
            vi.useRealTimers();
        }
        fireEvent.click(screen.getByRole('button', { name: 'Read again: contract.pdf' }));
        await waitFor(() => expect(mockedApi.reindexDocument).toHaveBeenCalledWith('d1', 'amd'));
    });

    it.each(SENTENCES.map(([state]) => state))('%s: names no provider once a model on this PC reads images', async (state) => {
        mockedApi.listDocuments.mockResolvedValue(library(doc({ state, reader: 'this_pc', provider: null })));
        mockedApi.reindexDocument.mockResolvedValue(doc(null));
        render(<DocumentLibrary />);

        const line = await screen.findByText("GAIA hasn't read the images and scanned pages yet. They stay on your PC.");
        expect(line).toHaveClass('doc-held-note');
        fireEvent.click(screen.getByRole('button', { name: 'Read again: contract.pdf' }));
        await waitFor(() => expect(mockedApi.reindexDocument).toHaveBeenCalledWith('d1', 'this_pc'));
    });

    it('only says so when GAIA will read the images here by itself', async () => {
        mockedApi.listDocuments.mockResolvedValue(library(doc({ state: 'changed', reader: 'this_pc', provider: null, reads_soon: true })));
        const { container } = render(<DocumentLibrary />);

        expect(await screen.findByText('GAIA will read the images and scanned pages on your PC soon.')).toHaveClass('doc-held-note');
        expect(container.querySelector('.doc-held button')).toBeNull();
    });

    it('fades sentence and button over together when the provider changes, and says it once', async () => {
        mockedApi.listDocuments.mockResolvedValue(library(doc({ state: 'added', ...FIREWORKS })));
        const { container } = render(<><DocumentLibrary /><LiveAnnouncer /></>);
        await screen.findByRole('button', { name: 'Send to Fireworks AI: contract.pdf' });
        const said: string[] = [];
        const region = screen.getByTestId('live-announcer');
        const watch = new MutationObserver(() => { if (region.textContent) said.push(stripIsolates(region.textContent)); });
        watch.observe(region, { childList: true, characterData: true, subtree: true });

        act(() => useChatStore.setState({ documents: [doc({ state: 'added', ...AMD })] }));

        const [leaving, coming] = [...container.querySelectorAll<HTMLElement>('.doc-held > .presence')];
        expect(leaving).toHaveAttribute('aria-hidden', 'true');
        expect(leaving).toHaveTextContent(/would go to .*Fireworks AI.*Send to .*Fireworks AI/);
        expect(coming).toHaveTextContent(/would go to .*AMD AI Developer Program.*Send to .*AMD AI Developer Program/);
        await waitFor(() => expect(container.querySelectorAll('.doc-held > .presence')).toHaveLength(1));
        act(() => useChatStore.setState({ documents: [doc({ state: 'added', ...AMD })] }));
        await waitFor(() => expect(said).toHaveLength(1));
        expect(said[0]).toBe("GAIA read the text, but not the images and scanned pages. They would go to AMD AI Developer Program, which you haven't agreed to.");
        watch.disconnect();
    });

    it('shows a file that broke later as failed, and counts it', async () => {
        const broken = { ...doc({ state: 'changed', ...FIREWORKS }), indexing_status: 'failed' as const, error_kind: 'corrupted', last_error: 'damaged' };
        mockedApi.listDocuments.mockResolvedValue(library(broken));
        const { container } = render(<DocumentLibrary />);

        expect(await screen.findByText("Can't be read")).toBeInTheDocument();
        expect(stripIsolates(container.querySelector('.doc-stats-failed')?.textContent ?? '')).toBe("1 couldn't be read");
        expect(screen.queryByText(/Fireworks/)).toBeNull();
    });

    it.each(SENTENCES.map(([state]) => state))('%s: opens the image setting instead of sending when the provider has no name', async (state) => {
        mockedApi.listDocuments.mockResolvedValue(library(doc({ state, reader: 'model:x', provider: null })));
        const { container } = render(<DocumentLibrary />);

        const link = await screen.findByRole('button', { name: 'Open “Reading images” in Settings' });
        const row = container.querySelector('.doc-held')!;
        expect(within(row as HTMLElement).getAllByRole('button')).toEqual([link]);
        fireEvent.click(link);

        expect(mockedApi.reindexDocument).not.toHaveBeenCalled();
        const store = useChatStore.getState();
        expect(store.showDocLibrary).toBe(false);
        expect(store.settingsSection).toBe('images');
        expect(store.settingsJump).toEqual({ section: 'images', target: '#vision-model' });
    });

    it('cuts a long provider name in the button only', async () => {
        const provider = 'The Northern Regional Shared Inference Gateway for Partners';
        mockedApi.listDocuments.mockResolvedValue(library(doc({ state: 'added', reader: 'north', provider })));
        render(<DocumentLibrary />);

        const button = await screen.findByRole('button', { name: `Send to ${provider}: contract.pdf` });
        expect(button).toHaveTextContent(/^Send to The Northern Regional Shared Inference…$/);
        expect(button).toHaveAttribute('title', `Send to ${provider}`);
        expect(screen.getByText(new RegExp(`They would go to ${provider},`))).toBeInTheDocument();
    });
});

describe('a document with images the reader failed on', () => {
    it('says so without a word about permission when they are read on this PC, and offers another try', async () => {
        mockedApi.listDocuments.mockResolvedValue(library(doc({ state: 'added', reader: 'this_pc', provider: null, failed: true })));
        mockedApi.reindexDocument.mockResolvedValue(doc(null));
        render(<DocumentLibrary />);

        const line = await screen.findByText("GAIA couldn't read some of the images and scanned pages.");
        expect(line).not.toHaveClass('doc-held-note');
        fireEvent.click(screen.getByRole('button', { name: 'Read again: contract.pdf' }));

        await waitFor(() => expect(mockedApi.reindexDocument).toHaveBeenCalledWith('d1', 'this_pc'));
    });

    it.each([
        ['agreed to', { agreed: true }, 'Read again', '.lucide-refresh-ccw'],
        ['not agreed to', { agreed: false }, 'Send to Fireworks AI', '.lucide-send'],
        ['an older PC says nothing about', {}, 'Send to Fireworks AI', '.lucide-send'],
    ])('names a provider %s, and the button asks for a yes only where one is missing', async (_who, agreed, action, icon) => {
        mockedApi.listDocuments.mockResolvedValue(library(doc({ state: 'added', ...FIREWORKS, failed: true, ...agreed })));
        mockedApi.reindexDocument.mockResolvedValue(doc(null));
        render(<DocumentLibrary />);

        expect(await screen.findByText("GAIA couldn't read some of the images and scanned pages. Reading them again sends them to Fireworks AI.")).toBeInTheDocument();
        const button = screen.getByRole('button', { name: `${action}: contract.pdf` });
        expect(button).toHaveClass('btn-secondary');
        expect(button.querySelector(icon)).not.toBeNull();
        fireEvent.click(button);

        await waitFor(() => expect(mockedApi.reindexDocument).toHaveBeenCalledWith('d1', 'fireworks'));
    });

    it.each([
        ['another provider', AMD, 'Send to AMD AI Developer Program'],
        ['a changed file', FIREWORKS, 'Send to Fireworks AI'],
    ])('switches the button and waits a moment after %s left it without a yes', async (_what, reader, action) => {
        mockedApi.listDocuments.mockResolvedValue(library(doc({ state: 'added', ...FIREWORKS, failed: true, agreed: true })));
        mockedApi.reindexDocument.mockResolvedValue(doc(null));
        const { container } = render(<DocumentLibrary />);
        expect(await screen.findByRole('button', { name: 'Read again: contract.pdf' })).toBeEnabled();

        vi.useFakeTimers();
        try {
            act(() => useChatStore.setState({ documents: [doc({ state: 'added', ...reader, failed: true, agreed: false })] }));
            const next = screen.getByRole('button', { name: `${action}: contract.pdf` });
            expect(next).toBeDisabled();
            fireEvent.click(next);
            expect(mockedApi.reindexDocument).not.toHaveBeenCalled();
            const [leaving] = [...container.querySelectorAll<HTMLElement>('.doc-held > .presence')];
            expect(leaving).toHaveAttribute('aria-hidden', 'true');
            expect(leaving).toHaveTextContent('Read again');
            act(() => { vi.advanceTimersByTime(600); });
        } finally {
            vi.useRealTimers();
        }
        const next = screen.getByRole('button', { name: `${action}: contract.pdf` });
        expect(next).toBeEnabled();
        fireEvent.click(next);
        await waitFor(() => expect(mockedApi.reindexDocument).toHaveBeenCalledWith('d1', reader.reader));
    });

    it('only waits once another model on this PC is about to read them', async () => {
        mockedApi.listDocuments.mockResolvedValue(library(doc({ state: 'added', reader: 'this_pc', provider: null, failed: true, reads_soon: true })));
        render(<DocumentLibrary />);
        expect(await screen.findByText('GAIA will read the images and scanned pages on your PC soon.')).toHaveClass('doc-held-note');
        expect(screen.queryByRole('button', { name: /Read again/ })).toBeNull();
    });
});

describe('the wording', () => {
    const states = SENTENCES.map(([state]) => state);

    it('says "a cloud provider" in every language when the provider has no name', () => {
        const some = { en: 'a cloud provider', de: 'einen Cloud-Anbieter', 'es-419': 'un proveedor en la nube', 'pt-BR': 'um provedor na nuvem', ar: 'مزوّد سحابي' };
        for (const [locale, name] of Object.entries(some)) {
            for (const state of states) {
                const text = heldImagesText({ state, reader: 'unknown', provider: null }, translator(locale));
                expect(text).toContain(name);
                expect(text).not.toContain('{');
            }
            expect(heldImagesText({ state: 'added', reader: 'unknown', provider: null, failed: true }, translator(locale))).toContain(name);
        }
    });

    it('names the setting by its own label in every language', () => {
        const links = {
            en: 'Open “Reading images” in Settings', de: '„Bilder lesen“ in den Einstellungen öffnen', 'es-419': 'Abrir “Leer imágenes” en Configuración',
            'pt-BR': 'Abrir “Leitura de imagens” em Configurações', ar: 'افتح «قراءة الصور» في الإعدادات',
        };
        for (const [locale, link] of Object.entries(links)) expect(stripIsolates(openVisionSettingText(translator(locale)))).toContain(link);
    });

    it('isolates the provider name in Arabic', () => {
        const text = heldImagesText({ state: 'added', ...FIREWORKS }, translator('ar'));
        expect(text).toContain('\u2068Fireworks AI\u2069');
        expect(stripIsolates(text)).toContain('ستُرسَل إلى Fireworks AI، ولم توافق على ذلك.');
    });
});
