// Copyright(C) 2026 Advanced Micro Devices, Inc. All rights reserved.
// SPDX-License-Identifier: MIT

import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { act, fireEvent, render, screen, waitFor, within } from '@testing-library/react-native';
import type { ReactNode } from 'react';
import { AccessibilityInfo, Platform } from 'react-native';
import { SafeAreaProvider } from 'react-native-safe-area-context';

import { INDEX_FAILURE_AWAY } from '@webui/utils/documentFailure';
import { failureHint, REMOVE_UNDO_MS } from '@webui/utils/documentLibrary.core';

import type { DocumentListResponse, IndexFolderResponse } from '@/api/client.types';
import { createFakeClient } from '@/api/fake';
import { GaiaApiError, GaiaError, GaiaNetworkError } from '@/api/errors';
import { GaiaClientProvider } from '@/data';
import { translator } from '@/i18n/useT';
import { pickDocuments, pickPhotos } from '@/platform/pickers';
import { withCloudConsent } from '@/features/cloud-consent/guard';
import { allowCloud, resetCloudConsentForTest } from '@/state/cloudConsent';
import { answerConsent, useCloudConsentPrompt } from '@/state/cloudConsentPrompt';
import { useConnectionStore } from '@/state/connection';
import { ThemeProvider } from '@/ui';
import { SheetHost } from '@/ui/overlays/SheetHost';
import { sheetStore } from '@/ui/overlays/sheetStore';

import { DocumentsScreen } from './DocumentsScreen';
import { useNextChatDocs } from './nextChatDocs';

jest.mock('@/features/nav/ScreenHeader', () => ({ ScreenHeader: () => null }));
jest.mock('@/platform/pickers', () => ({ pickDocuments: jest.fn(), pickPhotos: jest.fn() }));

const doc = (id: string, filename: string, status: string, size: number) => ({
    id,
    filename,
    filepath: `/docs/${filename}`,
    file_size: size,
    chunk_count: 3,
    indexed_at: new Date().toISOString(),
    indexing_status: status,
});

afterEach(() => act(() => sheetStore.reset()));

// Opens the Add documents sheet and taps one of its options.
async function addVia(option: string) {
    await fireEvent.press(await screen.findByTestId('docs-add'));
    await fireEvent.press(await screen.findByTestId(option));
}

async function openPathStep() {
    await addVia('docs-add-path');
    return screen.findByLabelText('Add a file or folder by path');
}

async function mount(client: ReturnType<typeof createFakeClient>, chatId?: string) {
    const queryClient = new QueryClient({ defaultOptions: { queries: { retry: false } } });
    const wrap = ({ children }: { children: ReactNode }) => (
        <QueryClientProvider client={queryClient}>
            <GaiaClientProvider client={client}>
                <SafeAreaProvider initialMetrics={{ frame: { x: 0, y: 0, width: 390, height: 800 }, insets: { top: 0, left: 0, right: 0, bottom: 0 } }}>
                    <ThemeProvider>
                        <SheetHost>{children}</SheetHost>
                    </ThemeProvider>
                </SafeAreaProvider>
            </GaiaClientProvider>
        </QueryClientProvider>
    );
    await render(<DocumentsScreen chatId={chatId} />, { wrapper: wrap });
    return queryClient;
}

describe('DocumentsScreen', () => {
    it('lists documents with a count and total size, and no chooser without a chat', async () => {
        const documents = [doc('a', 'notes.txt', 'complete', 2048), doc('b', 'bad.pdf', 'failed', 1024)];
        await mount(createFakeClient({ documents: { documents, total: 2, total_chunks: 6, total_size_bytes: 3072 } as DocumentListResponse }));
        expect(await screen.findByText(/notes\.txt/)).toBeTruthy();
        expect(screen.getByText(/^\u2066?1\u2069? document · \u2066?3 KB\u2069?$/)).toBeTruthy();
        expect(screen.getByText(/couldn't be read/)).toBeTruthy();
        expect(screen.getByText(/3 KB/)).toBeTruthy();
        expect(screen.getByText(/Adds to your next new chat/)).toBeTruthy();
    });

    it.each([
        ['changed', {}],
        ['failed, agreed to', { state: 'added', failed: true, agreed: true }],
        ['failed, not agreed to', { state: 'added', failed: true, agreed: false }],
        ['failed, on an older PC', { state: 'added', failed: true }],
    ])('Read again asks about the provider first, then names it to the PC (%s)', async (_what, images) => {
        resetCloudConsentForTest();
        await allowCloud('pc-1', 'fireworks', 'Fireworks AI');
        useConnectionStore.setState({ connection: { baseUrl: 'https://pc', pcId: 'pc-1' } });
        const held = { ...doc('a', 'lease.pdf', 'complete', 2048), images_held: { state: 'changed', reader: 'fireworks', provider: 'Fireworks AI', ...images } };
        const client = createFakeClient({ documents: { documents: [held], total: 1, total_chunks: 3, total_size_bytes: 2048 } as unknown as DocumentListResponse });
        jest.spyOn(client, 'getActiveModel').mockResolvedValue({ provider: 'local', model: 'Qwen4', remote: false, inference_remote: false, images_remote: true, images_provider: 'fireworks', images_provider_name: 'Fireworks AI', image_reader: 'fireworks' } as never);
        const reindex = jest.spyOn(client, 'reindexDocument').mockResolvedValue(held as never);
        await mount(withCloudConsent(client, 'pc-1') as typeof client);

        await fireEvent.press(await screen.findByLabelText('Read again: lease.pdf'));
        await waitFor(() => expect(useCloudConsentPrompt.getState().asks).toHaveLength(1));
        const ask = useCloudConsentPrompt.getState().asks[0]!;
        expect(ask).toMatchObject({ about: 'file', again: true, place: { provider: 'fireworks' } });
        expect(reindex).not.toHaveBeenCalled();
        await act(async () => answerConsent(ask.key, true));
        await waitFor(() => expect(reindex).toHaveBeenCalledWith('a', expect.objectContaining({ imageReader: 'fireworks' })));
        useConnectionStore.setState({ connection: null });
        resetCloudConsentForTest();
    });

    it('says so when Read again left the images unread', async () => {
        useConnectionStore.setState({ connection: { baseUrl: 'https://pc', pcId: 'pc-1' } });
        const held = (images_held: object) => ({ ...doc('a', 'lease.pdf', 'complete', 2048), images_held });
        const here = held({ state: 'changed', reader: 'this_pc', provider: null });
        const client = createFakeClient({ documents: { documents: [here], total: 1, total_chunks: 3, total_size_bytes: 2048 } as unknown as DocumentListResponse });
        jest.spyOn(client, 'getActiveModel').mockResolvedValue({ provider: 'local', model: 'Qwen4', remote: false, inference_remote: false, images_remote: false, image_reader: 'this_pc' } as never);
        jest.spyOn(client, 'reindexDocument').mockResolvedValue(held({ state: 'changed', reader: 'model:x', provider: null }) as never);
        await mount(withCloudConsent(client, 'pc-1') as typeof client);

        expect(await screen.findByText("GAIA hasn't read the images and scanned pages yet. They stay on your PC.")).toBeTruthy();
        await fireEvent.press(screen.getByLabelText('Read again: lease.pdf'));

        expect(await screen.findByText(/because they would go to a cloud provider/)).toBeTruthy();
        useConnectionStore.setState({ connection: null });
    });

    it('sends images that stay on the PC nowhere else, without a question, also when a provider reads them by then', async () => {
        resetCloudConsentForTest();
        useConnectionStore.setState({ connection: { baseUrl: 'https://pc', pcId: 'pc-1' } });
        const held = (images_held: object) => ({ ...doc('a', 'lease.pdf', 'complete', 2048), images_held });
        const client = createFakeClient({ documents: { documents: [held({ state: 'changed', reader: 'this_pc', provider: null })], total: 1, total_chunks: 3, total_size_bytes: 2048 } as unknown as DocumentListResponse });
        jest.spyOn(client, 'getActiveModel').mockResolvedValue({ provider: 'local', model: 'Qwen4', remote: false, inference_remote: false, images_remote: true, images_provider: 'fireworks', images_provider_name: 'Fireworks AI', image_reader: 'fireworks' } as never);
        const reindex = jest.spyOn(client, 'reindexDocument').mockResolvedValue(held({ state: 'changed', reader: 'fireworks', provider: 'Fireworks AI' }) as never);
        await mount(withCloudConsent(client, 'pc-1') as typeof client);

        await fireEvent.press(await screen.findByLabelText('Read again: lease.pdf'));

        await waitFor(() => expect(reindex).toHaveBeenCalledTimes(1));
        expect(reindex.mock.calls[0]![1]).toMatchObject({ imageReader: 'this_pc' });
        expect(useCloudConsentPrompt.getState().asks).toEqual([]);
        expect(await screen.findByText(/because they would go to .*Fireworks AI/)).toBeTruthy();
        useConnectionStore.setState({ connection: null });
    });

    (Platform.OS === 'web' ? it.skip : it)('says once, politely, that another provider would get the images', async () => {
        const say = jest.spyOn(AccessibilityInfo, 'announceForAccessibilityWithOptions').mockImplementation(() => undefined);
        const list = (provider: string) => ({ documents: ['a', 'b'].map((id) => ({ ...doc(id, `${id}.pdf`, 'complete', 2048), images_held: { state: 'added', reader: provider, provider } })), total: 2, total_chunks: 3, total_size_bytes: 4096 }) as unknown as DocumentListResponse;
        const client = createFakeClient({ documents: list('Fireworks AI') });
        const queryClient = await mount(client);
        expect(await screen.findAllByText(/would go to .*Fireworks AI/)).toHaveLength(2);
        expect(say).not.toHaveBeenCalled();

        jest.spyOn(client, 'listDocuments').mockResolvedValue(list('Anthropic Claude'));
        await act(async () => { await queryClient.invalidateQueries(); });
        expect((await screen.findAllByText(/would go to .*Anthropic Claude/)).length).toBeGreaterThan(0);
        await act(async () => { await queryClient.invalidateQueries(); });

        expect(say).toHaveBeenCalledTimes(1);
        expect(say).toHaveBeenCalledWith(expect.stringContaining('Anthropic Claude'), { queue: true });
        say.mockRestore();
    });

    it('explains the library under the title, with the same words as the PC', async () => {
        await mount(createFakeClient());
        expect(await screen.findByText(/Documents you add here go to your next new chat\./)).toBeTruthy();
    });

    it('renders the empty library without a React.Fragment onLayout warning', async () => {
        const error = jest.spyOn(console, 'error').mockImplementation(() => undefined);
        try {
            await mount(createFakeClient());
            expect(await screen.findByText('No documents yet')).toBeTruthy();
            expect(error.mock.calls.filter((c) => String(c[0]).includes('onLayout'))).toEqual([]);
        } finally {
            error.mockRestore();
        }
    });

    it('puts the chooser and adder inside the list so the whole screen scrolls', async () => {
        await mount(createFakeClient({ documents: { documents: [doc('a', 'notes.txt', 'complete', 2048)], total: 1, total_chunks: 3, total_size_bytes: 2048 } as DocumentListResponse }));
        // The list exists while loading too; the top block appears only once the library has loaded.
        await screen.findByTestId('docs-top');
        const list = screen.getByLabelText('Document library');
        expect(within(list).getByTestId('docs-top')).toBeTruthy();
        expect(within(list).getByText('Add documents')).toBeTruthy();
    });

    it('says so when the library is empty', async () => {
        await mount(createFakeClient());
        expect(await screen.findByText('No documents yet')).toBeTruthy();
    });

    it('shows a load failure with Try again, which reads the library again', async () => {
        const client = createFakeClient();
        const listDocuments = jest.fn().mockRejectedValueOnce(new Error('backend is starting')).mockResolvedValue({ documents: [], total: 0, total_chunks: 0, total_size_bytes: 0 });
        client.listDocuments = listDocuments;
        await mount(client);
        expect(await screen.findByText(/Couldn't load your documents: backend is starting/)).toBeTruthy();
        fireEvent.press(screen.getByText('Try again'));
        expect(await screen.findByText('No documents yet')).toBeTruthy();
        expect(listDocuments).toHaveBeenCalledTimes(2);
    });

    describe('adding a file from the phone', () => {
        const file = (name: string) => ({ uri: `file:///cache/${name}`, name, mimeType: null, size: 10 });
        const chat = { id: 'c1', title: 'A chat', created_at: '2026-11-14T00:00:00Z', updated_at: '2026-11-14T00:00:00Z', model: '', system_prompt: null, message_count: 1, document_ids: [] };

        it('uploads it and attaches it to the chat the library was opened from', async () => {
            (pickDocuments as jest.Mock).mockResolvedValue([file('notes.txt')]);
            const client = createFakeClient({ sessions: [chat] });
            await mount(client, 'c1');
            await addVia('docs-add-file');
            expect(await screen.findByText(/Added ⁦notes\.txt⁩ to/)).toBeTruthy();
            expect(client.uploaded.map((f) => f.name)).toEqual(['notes.txt']);
            expect(client.attached).toEqual([{ sessionId: 'c1', docId: 'doc-1' }]);
            await waitFor(() => expect(screen.getAllByText(/notes\.txt/).length).toBeGreaterThan(1));
        });

        it('shows the category help when GAIA refuses the file', async () => {
            (pickDocuments as jest.Mock).mockResolvedValue([file('big.pdf')]);
            const documentUploadError = new GaiaApiError(400, 'too big', undefined, undefined, { status: 'too_large', max_mb: 20 });
            await mount(createFakeClient({ documentUploadError }));
            await addVia('docs-add-file');
            expect(await screen.findByText('"big.pdf" is too large')).toBeTruthy();
            expect(screen.getByText(/up to 20 MB/)).toBeTruthy();
        });

        it("never shows the PC's raw indexing error, and gives a failed add with no kind no detail line", async () => {
            (pickDocuments as jest.Mock).mockResolvedValue([file('handbook.pdf')]);
            const documentUploadError = new GaiaApiError(500, 'Failed to index document: RAG indexing failed for handbook.pdf: disk is read-only.');
            await mount(createFakeClient({ documentUploadError }));
            await addVia('docs-add-file');
            expect(await screen.findByText(/handbook\.pdf.* couldn't be added\. Try again, or see why in GAIA on your PC\./)).toBeTruthy();
            expect(screen.queryByText(/disk is read-only|RAG indexing|Failed to index/)).toBeNull();
            expect(screen.queryByText('An unexpected error occurred during indexing.')).toBeNull();
            expect(screen.queryByText(/500/)).toBeNull();
        });

        it('shows a warning, and no spinner, when the paired connection cannot send files yet', async () => {
            (pickDocuments as jest.Mock).mockResolvedValue([file('notes.txt')]);
            const refused = Object.assign(new GaiaError('mobileApp.pairing.uploadUnsupported'), { code: 'unsupported_body' });
            const documentUploadError = new GaiaNetworkError('http://pc', refused);
            await mount(createFakeClient({ documentUploadError }));
            await addVia('docs-add-file');
            expect(await screen.findByText(/can't send files to your PC yet/)).toBeTruthy();
            expect(screen.queryByText(/Indexing notes\.txt/)).toBeNull();
        });

        it('rules out an unsupported type before sending it', async () => {
            (pickDocuments as jest.Mock).mockResolvedValue([file('clip.mp4')]);
            const client = createFakeClient();
            await mount(client);
            await addVia('docs-add-file');
            expect(await screen.findByText('Video files not supported')).toBeTruthy();
            expect(client.uploaded).toEqual([]);
        });
    });

    describe('adding by a path on the PC', () => {
        const chat = { id: 'c1', title: 'A chat', created_at: '2026-11-14T00:00:00Z', updated_at: '2026-11-14T00:00:00Z', model: '', system_prompt: null, message_count: 1, document_ids: [] };
        const typePath = async (path: string) => {
            await fireEvent.changeText(await openPathStep(), path);
            await fireEvent.press(screen.getByTestId('docs-path-add'));
        };

        it('sends the path as typed, trimmed, for the open chat to read, attaches it and clears the box', async () => {
            const client = createFakeClient({ sessions: [chat] });
            await mount(client, 'c1');
            await typePath('  /Users/me/Documents/notes.txt ');
            expect(await screen.findByText(/Added ⁦notes\.txt⁩ to/)).toBeTruthy();
            expect(client.uploadedPaths).toEqual([{ filepath: '/Users/me/Documents/notes.txt', sessionId: 'c1' }]);
            expect(client.indexedFolders).toEqual([]);
            expect(client.attached).toEqual([{ sessionId: 'c1', docId: 'doc-1' }]);
            expect((await openPathStep()).props.value).toBe('');
        });

        it('adds a typed folder at its top level only and says what it added', async () => {
            const folderDoc = (id: string, filename: string) => ({ ...doc(id, filename, 'complete', 100), filepath: `/Users/me/Contracts/${filename}` });
            const pcFolders = { '/Users/me/Contracts': { indexed: 2, failed: 0, skipped: 1, skipped_images: 0, documents: [folderDoc('k1', 'msa.pdf'), folderDoc('k2', 'nda.docx')] as IndexFolderResponse['documents'], errors: [] } };
            const client = createFakeClient({ sessions: [chat], pcFolders });
            await mount(client, 'c1');
            await typePath('/Users/me/Contracts');
            expect(await screen.findByText(/^Added 2 files from "\u2066Contracts\u2069"\. Skipped 1 file of a type GAIA can't add\. Subfolders aren't included\.$/)).toBeTruthy();
            expect(client.indexedFolders).toEqual([{ folderPath: '/Users/me/Contracts', recursive: false, sessionId: 'c1' }]);
            expect(client.attached).toEqual([{ sessionId: 'c1', docId: 'k1' }, { sessionId: 'c1', docId: 'k2' }]);
        });

        it('adds the subfolders too when Include subfolders is on', async () => {
            const pcFolders = { '/Users/me/Contracts': { indexed: 1, failed: 0, skipped: 0, skipped_images: 0, documents: [{ ...doc('k1', 'msa.pdf', 'complete', 100), filepath: '/Users/me/Contracts/msa.pdf' }] as IndexFolderResponse['documents'], errors: [] } };
            const client = createFakeClient({ sessions: [chat], pcFolders });
            await mount(client, 'c1');
            const field = await openPathStep();
            await fireEvent.press(screen.getByTestId('docs-path-subfolders'));
            await fireEvent.changeText(field, '/Users/me/Contracts');
            await fireEvent.press(screen.getByTestId('docs-path-add'));
            expect(await screen.findByText(/^Added 1 file from "\u2066Contracts\u2069"\.$/)).toBeTruthy();
            expect(client.indexedFolders).toEqual([{ folderPath: '/Users/me/Contracts', recursive: true, sessionId: 'c1' }]);
        });

        it('isolates an Arabic folder name first-strong, so its words keep their order', async () => {
            const pcFolders = { '/Users/me/مستندات العمل': { indexed: 1, failed: 0, skipped: 0, skipped_images: 0, documents: [{ ...doc('k1', 'a.pdf', 'complete', 100), filepath: '/Users/me/مستندات العمل/a.pdf' }] as IndexFolderResponse['documents'], errors: [] } };
            await mount(createFakeClient({ sessions: [chat], pcFolders }), 'c1');
            await typePath('/Users/me/مستندات العمل');
            expect(await screen.findByText(/"\u2068مستندات العمل\u2069"/)).toBeTruthy();
        });

        it("shows the PC's refusal as it sent it and keeps the path for another try", async () => {
            const documentUploadError = new GaiaApiError(403, "Away from the PC, GAIA shows files only from the folders a chat was given. Keychains isn't in this chat's folders.");
            const client = createFakeClient({ sessions: [chat], documentUploadError });
            await mount(client, 'c1');
            await typePath('/Users/me/Library/Keychains');
            expect(await screen.findByText(/Keychains isn't in this chat's folders/)).toBeTruthy();
            expect(client.indexedFolders).toEqual([]);
            expect((await openPathStep()).props.value).toBe('/Users/me/Library/Keychains');
        });

        it("words a refusal code in the app's language, with the PC's sentence for a code it lacks", async () => {
            const refuse = (code: string) => new GaiaApiError(403, 'PC sentence for an odd code.', undefined, undefined, { code, name: 'Keychains' });
            await mount(createFakeClient({ sessions: [chat], documentUploadError: refuse('not_in_chat_folders') }), 'c1');
            await typePath('/Users/me/Library/Keychains');
            expect(await screen.findByText(/Keychains isn't in this chat's folders: add its folder to the chat on your PC/)).toBeTruthy();
            expect(screen.queryByText(/PC sentence/)).toBeNull();
            await screen.unmount();
            await mount(createFakeClient({ sessions: [chat], documentUploadError: refuse('something_new') }), 'c1');
            await typePath('/Users/me/Library/Keychains');
            // The PC's English sentence is its own detail line; the message is ours.
            expect(await screen.findByText('PC sentence for an odd code.')).toBeTruthy();
            expect(screen.getByText("GAIA can't read files in that location")).toBeTruthy();
        });

        it("keeps a folder's unreadable-file reason out of the translated sentence", async () => {
            const bad = doc('k1', 'msa.pdf', 'complete', 100);
            const pcFolders = { '/Users/me/Contracts': { indexed: 1, failed: 1, skipped: 0, skipped_images: 0, documents: [bad] as IndexFolderResponse['documents'], errors: ['scan.pdf: the file is damaged\ntrace'] } };
            await mount(createFakeClient({ sessions: [chat], pcFolders }), 'c1');
            await typePath('/Users/me/Contracts');
            expect(await screen.findByText('scan.pdf: the file is damaged')).toBeTruthy();
            expect(screen.getByText(/1 file couldn't be added\. Subfolders aren't included\.$/)).toBeTruthy();
        });

        it("drops the PC's stand-in sentence from a folder's failure line when the notice already names the cause", async () => {
            const pcFolders = {
                '/Users/me/Contracts': {
                    indexed: 0, failed: 1, skipped: 0, skipped_images: 0, documents: [] as IndexFolderResponse['documents'],
                    errors: [`scan.pdf: ${INDEX_FAILURE_AWAY}`], failures: [{ file: 'scan.pdf', kind: 'corrupted' }],
                },
            };
            await mount(createFakeClient({ sessions: [chat], pcFolders }), 'c1');
            await typePath('/Users/me/Contracts');
            expect(await screen.findByText(/1 file couldn't be added/)).toBeTruthy();
            expect(screen.queryByText(/server logs/)).toBeNull();
            expect(screen.queryByText(failureHint(translator('en'), 'corrupted')!)).toBeNull();
        });

        it("leaves a folder's failure detail empty for the stand-in sentence with an unmapped or no kind", async () => {
            const pcFolders = {
                '/Users/me/Contracts': {
                    indexed: 0, failed: 1, skipped: 0, skipped_images: 0, documents: [] as IndexFolderResponse['documents'],
                    errors: [`scan.pdf: ${INDEX_FAILURE_AWAY}`],
                },
            };
            await mount(createFakeClient({ sessions: [chat], pcFolders }), 'c1');
            await typePath('/Users/me/Contracts');
            expect(await screen.findByText(/1 file couldn't be added/)).toBeTruthy();
            expect(screen.queryByText(/server logs/)).toBeNull();
        });

        it('has no path box without an open chat, whose folders the PC would read from', async () => {
            await mount(createFakeClient());
            await fireEvent.press(await screen.findByTestId('docs-add'));
            expect(await screen.findByTestId('docs-add-file')).toBeTruthy();
            expect(screen.queryByTestId('docs-add-path')).toBeNull();
            expect(screen.queryByTestId('docs-browse')).toBeNull();
        });
    });

    describe('remove with Undo', () => {
        const library = () => ({ documents: [doc('a', 'notes.txt', 'complete', 2048)], total: 1, total_chunks: 3, total_size_bytes: 2048 }) as DocumentListResponse;
        beforeEach(() => jest.useFakeTimers());
        afterEach(() => jest.useRealTimers());

        it('Undo puts the row back and the document is never deleted', async () => {
            const client = createFakeClient({ documents: library() });
            await mount(client);
            await fireEvent.press(await screen.findByLabelText('Remove notes.txt'));
            expect(screen.queryByLabelText('Remove notes.txt')).toBeNull();
            await fireEvent.press(screen.getByText('Undo'));
            await act(() => jest.advanceTimersByTimeAsync(REMOVE_UNDO_MS * 2));
            expect(screen.getByLabelText('Remove notes.txt')).toBeTruthy();
            expect(client.documentActions).toEqual([]);
        });

        it('without Undo the DELETE goes out once the window ends, not before', async () => {
            const client = createFakeClient({ documents: library() });
            await mount(client);
            await fireEvent.press(await screen.findByLabelText('Remove notes.txt'));
            await act(() => jest.advanceTimersByTimeAsync(REMOVE_UNDO_MS - 1));
            expect(client.documentActions).toEqual([]);
            await act(() => jest.advanceTimersByTimeAsync(1));
            expect(client.documentActions).toEqual([{ action: 'delete', docId: 'a' }]);
        });

        it('a failed DELETE brings the row back, saying our words and not the PC\'s reason', async () => {
            const client = createFakeClient({ documents: library(), documentFailures: { delete: 'disk is read-only' } });
            await mount(client);
            await fireEvent.press(await screen.findByLabelText('Remove notes.txt'));
            await act(() => jest.advanceTimersByTimeAsync(REMOVE_UNDO_MS));
            expect(await screen.findByText("Couldn't remove notes.txt.")).toBeTruthy();
            expect(screen.queryByText(/disk is read-only/)).toBeNull();
            expect(screen.getByLabelText('Remove notes.txt')).toBeTruthy();
        });
    });

    describe('attaching a library document', () => {
        const library = () => ({ documents: [doc('a', 'notes.txt', 'complete', 2048), doc('b', 'bad.pdf', 'failed', 1024)], total: 2, total_chunks: 6, total_size_bytes: 3072 }) as DocumentListResponse;
        const chat = { id: 'c1', title: 'A chat', created_at: '2026-11-14T00:00:00Z', updated_at: '2026-11-14T00:00:00Z', model: '', system_prompt: null, message_count: 1, document_ids: ['b'] };
        beforeEach(() => useNextChatDocs.getState().clear());

        it('holds it for the next chat in the store New chat reads, and offers nothing for an unreadable document', async () => {
            await mount(createFakeClient({ documents: library() }));
            expect(screen.queryByLabelText('Add bad.pdf to your next chat')).toBeNull();
            fireEvent.press(await screen.findByLabelText('Add notes.txt to your next chat'));
            expect(await screen.findByText(/notes\.txt will be added to your next new chat/)).toBeTruthy();
            expect(useNextChatDocs.getState().ids).toEqual(['a']);
            expect(screen.queryByLabelText('Add notes.txt to your next chat')).toBeNull();
        });

        it('attaches it to the chat the library was opened from', async () => {
            const client = createFakeClient({ documents: library(), sessions: [chat] });
            await mount(client, 'c1');
            fireEvent.press(await screen.findByLabelText(/Add notes\.txt to/));
            expect(await screen.findByText(/Added ⁦notes\.txt⁩ to/)).toBeTruthy();
            expect(client.attached).toEqual([{ sessionId: 'c1', docId: 'a' }]);
            expect(useNextChatDocs.getState().ids).toEqual([]);
        });
    });

    describe('groups and meta line (DOC-01, DOC-02, DOC-42)', () => {
        const withUsers = (id: string, name: string, using: number) => ({ ...doc(id, name, 'complete', 2048), sessions_using: using });
        const lib = (documents: ReturnType<typeof withUsers>[]) => ({ documents, total: documents.length, total_chunks: 3, total_size_bytes: 2048 * documents.length }) as DocumentListResponse;
        const chat = { id: 'c1', title: 'A chat', created_at: '2026-11-14T00:00:00Z', updated_at: '2026-11-14T00:00:00Z', model: '', system_prompt: null, message_count: 1, document_ids: ['h1', 'h2'] };
        beforeEach(() => useNextChatDocs.getState().clear());

        it('groups what the chat holds first, then the rest, each with its meta line', async () => {
            const documents = [withUsers('h1', 'here.txt', 1), withUsers('h2', 'both.txt', 3), withUsers('o1', 'elsewhere.txt', 2), withUsers('o2', 'single.txt', 1), withUsers('n1', 'nowhere.txt', 0)];
            await mount(createFakeClient({ documents: lib(documents), sessions: [chat] }), 'c1');
            expect(await screen.findByText('In this chat')).toBeTruthy();
            expect(screen.getByText('Other documents')).toBeTruthy();
            expect(screen.getByText(/^also in \u2066?2\u2069? other chats$/)).toBeTruthy();
            expect(screen.getByText(/^in \u2066?2\u2069? chats$/)).toBeTruthy();
            expect(screen.getByText(/^in \u2066?1\u2069? chat$/)).toBeTruthy();
            expect(screen.getByText('not in a chat')).toBeTruthy();
        });

        it('says one other chat, not chats', async () => {
            await mount(createFakeClient({ documents: lib([withUsers('h1', 'here.txt', 2)]), sessions: [chat] }), 'c1');
            expect(await screen.findByText(/^also in \u2066?1\u2069? other chat$/)).toBeTruthy();
        });

        it('titles one group Your documents when the chat holds none of them', async () => {
            await mount(createFakeClient({ documents: lib([withUsers('o1', 'elsewhere.txt', 0)]), sessions: [{ ...chat, document_ids: [] }] }), 'c1');
            expect(await screen.findByText('Your documents')).toBeTruthy();
            expect(screen.queryByText('In this chat')).toBeNull();
        });

        it('puts a document held for the next chat under its own group, with no meta line, and none for an unreadable one', async () => {
            useNextChatDocs.getState().add(['x']);
            const documents = [withUsers('x', 'held.txt', 0), { ...withUsers('f', 'bad.pdf', 0), indexing_status: 'failed' }];
            await mount(createFakeClient({ documents: lib(documents) }));
            expect(await screen.findByText('For your next new chat')).toBeTruthy();
            expect(screen.getByText('Other documents')).toBeTruthy();
            expect(screen.queryByText('not in a chat')).toBeNull();
        });

        it('offers no row action while the chat is loading, so a document it holds is never offered again', async () => {
            const client = createFakeClient({ documents: lib([withUsers('h1', 'here.txt', 1), withUsers('o1', 'elsewhere.txt', 2)]), sessions: [chat] });
            const loaded = client.getSession.bind(client);
            let release: () => void = () => undefined;
            const gate = new Promise<void>((resolve) => {
                release = resolve;
            });
            client.getSession = async (id) => {
                await gate;
                return loaded(id);
            };
            await mount(client, 'c1');
            expect((await screen.findAllByText(/here\.txt/)).length).toBeGreaterThan(0);
            expect(screen.queryByLabelText(/Add here\.txt to/)).toBeNull();
            expect(screen.queryByLabelText(/Add elsewhere\.txt to/)).toBeNull();
            await act(async () => release());
            expect(await screen.findByLabelText(/Add elsewhere\.txt to “A chat”/)).toBeTruthy();
            expect(screen.queryByLabelText(/Add here\.txt to/)).toBeNull();
        });

        it('shows the row action only for a document not yet in the chat', async () => {
            await mount(createFakeClient({ documents: lib([withUsers('h1', 'here.txt', 1), withUsers('o1', 'elsewhere.txt', 2)]), sessions: [chat] }), 'c1');
            // Wait for the chat itself: until it loads, every document is offered to an untitled chat.
            expect(await screen.findByLabelText(/Add elsewhere\.txt to “A chat”/)).toBeTruthy();
            expect(screen.queryByLabelText(/Add here\.txt to/)).toBeNull();
            expect(screen.queryByText('Add to this chat')).toBeNull();
        });

        it('names the row action for the next chat outside a chat', async () => {
            await mount(createFakeClient({ documents: lib([withUsers('o1', 'elsewhere.txt', 0)]) }));
            expect(await screen.findByLabelText('Add elsewhere.txt to your next chat')).toBeTruthy();
        });
    });

    describe('the target line', () => {
        const chat = { id: 'c1', title: 'Board prep', created_at: '2026-11-14T00:00:00Z', updated_at: '2026-11-14T00:00:00Z', model: '', system_prompt: null, message_count: 1, document_ids: [] };

        it('names the chat with a Change link that opens a two-option sheet', async () => {
            await mount(createFakeClient({ sessions: [chat] }), 'c1');
            expect(await screen.findByTestId('docs-target-change')).toBeTruthy();
            await waitFor(() => expect(screen.getByTestId('docs-target-value').props.children).toContain('Board prep'));
            await fireEvent.press(screen.getByTestId('docs-target-change'));
            expect(await screen.findByTestId('docs-target-chat')).toBeTruthy();
            await fireEvent.press(screen.getByTestId('docs-target-next'));
            await waitFor(() => expect(screen.getByTestId('docs-target-value').props.children).toBe('Adds to your next new chat'));
        });

        it('has no Change outside a chat', async () => {
            await mount(createFakeClient());
            expect(await screen.findByTestId('docs-target')).toBeTruthy();
            expect(screen.queryByTestId('docs-target-change')).toBeNull();
        });
    });

    describe('the Add documents sheet', () => {
        const chat = { id: 'c1', title: 'A chat', created_at: '2026-11-14T00:00:00Z', updated_at: '2026-11-14T00:00:00Z', model: '', system_prompt: null, message_count: 1, document_ids: [] };

        it('offers photos, files, the PC browser and a path, and each reaches its handler', async () => {
            const onBrowse = jest.fn();
            (pickPhotos as jest.Mock).mockResolvedValue([]);
            (pickDocuments as jest.Mock).mockResolvedValue([]);
            const queryClient = new QueryClient({ defaultOptions: { queries: { retry: false } } });
            await render(
                <QueryClientProvider client={queryClient}>
                    <GaiaClientProvider client={createFakeClient({ sessions: [chat] })}>
                        <SafeAreaProvider initialMetrics={{ frame: { x: 0, y: 0, width: 390, height: 800 }, insets: { top: 0, left: 0, right: 0, bottom: 0 } }}>
                            <ThemeProvider>
                                <SheetHost>
                                    <DocumentsScreen chatId="c1" onBrowseFiles={onBrowse} />
                                </SheetHost>
                            </ThemeProvider>
                        </SafeAreaProvider>
                    </GaiaClientProvider>
                </QueryClientProvider>,
            );
            await fireEvent.press(await screen.findByTestId('docs-add'));
            for (const id of ['docs-add-photos', 'docs-add-file', 'docs-browse', 'docs-add-path']) expect(await screen.findByTestId(id)).toBeTruthy();
            await fireEvent.press(screen.getByTestId('docs-add-photos'));
            await waitFor(() => expect(pickPhotos).toHaveBeenCalledTimes(1));
            await addVia('docs-add-file');
            await waitFor(() => expect(pickDocuments).toHaveBeenCalled());
            await addVia('docs-browse');
            expect(onBrowse).toHaveBeenCalledWith('c1');
            expect(await openPathStep()).toBeTruthy();
            expect(screen.getByText('Include subfolders')).toBeTruthy();
        });
    });

    describe('the empty library', () => {
        it('shows an icon, the message, a hint and the Add documents button, and the button opens the sheet', async () => {
            await mount(createFakeClient());
            expect(await screen.findByTestId('docs-empty')).toBeTruthy();
            expect(screen.getByText('No documents yet')).toBeTruthy();
            expect(screen.getByText('Documents you add will appear here.')).toBeTruthy();
            expect(screen.getAllByTestId('docs-add')).toHaveLength(1);
            await fireEvent.press(screen.getByTestId('docs-add'));
            expect(await screen.findByTestId('docs-add-file')).toBeTruthy();
        });
    });

    describe('the library filter (DOC-42)', () => {
        const many = Array.from({ length: 6 }, (_, i) => doc(`m${i}`, `report-${i}.pdf`, 'complete', 2048));
        const lib = (documents: typeof many) => ({ documents, total: documents.length, total_chunks: 3, total_size_bytes: 2048 * documents.length }) as DocumentListResponse;

        it('is not shown for a short library', async () => {
            await mount(createFakeClient({ documents: lib(many.slice(0, 5)) }));
            await screen.findByText(/report-0\.pdf/);
            expect(screen.queryByTestId('docs-filter')).toBeNull();
        });

        it('appears once there are six documents', async () => {
            await mount(createFakeClient({ documents: lib(many) }));
            expect(await screen.findByTestId('docs-filter')).toBeTruthy();
        });

        it('narrows by name, ignoring case', async () => {
            await mount(createFakeClient({ documents: lib([...many, doc('g', 'garden-notes.txt', 'complete', 10)]) }));
            fireEvent.changeText(await screen.findByLabelText('Filter documents'), 'GARDEN');
            expect(await screen.findByText(/garden-notes\.txt/)).toBeTruthy();
            expect(screen.queryByText(/report-0\.pdf/)).toBeNull();
        });

        it('says so when nothing matches, without the empty-library message', async () => {
            await mount(createFakeClient({ documents: lib(many) }));
            fireEvent.changeText(await screen.findByLabelText('Filter documents'), 'zzz');
            expect(await screen.findByText(/^No documents match “\u2066?zzz\u2069?”\.$/)).toBeTruthy();
            expect(screen.queryByText('No documents yet')).toBeNull();
        });
    });
});

// The web renderer reports no accessibilityState.
const describeNative = Platform.OS === 'web' ? describe.skip : describe;

describeNative('Use in chat, while “Add documents to” changes', () => {
    beforeEach(() => useNextChatDocs.setState({ ids: [] }));

    async function open() {
        const chat = { id: 'chat-1', title: 'A chat', document_ids: [] as string[] };
        const documents = [doc('a', 'a.pdf', 'complete', 10)];
        const client = createFakeClient({ sessions: [chat as never], documents: { documents, total: 1, total_chunks: 3, total_size_bytes: 10 } as DocumentListResponse });
        const asked: { answer: () => void; refuse: (e: unknown) => void }[] = [];
        const attach = jest.spyOn(client, 'attachDocument').mockImplementation(() => new Promise<void>((answer, refuse) => asked.push({ answer: () => answer(), refuse })));
        const getSession = client.getSession;
        // The PC's list of the chat is whatever `chat` holds now.
        jest.spyOn(client, 'getSession').mockImplementation(async (...args) => ({ ...(await getSession(...args)), document_ids: chat.document_ids }));
        await mount(client, 'chat-1');
        await screen.findByTestId('doc-attach');
        return { chat, asked, attach };
    }
    const busy = () => !!screen.getByTestId('doc-attach').props.accessibilityState.busy;
    const press = () => fireEvent.press(screen.getByTestId('doc-attach'));
    async function addTo(target: 'chat' | 'next') {
        await fireEvent.press(screen.getByTestId('docs-target-change'));
        await fireEvent.press(await screen.findByTestId(`docs-target-${target}`));
        // The screen is hidden from queries until the sheet has closed.
        const line = () => String(screen.getByTestId('docs-target-value').props.children);
        await waitFor(() => expect(line()).toContain(target === 'next' ? 'your next new chat' : 'A chat'));
    }

    it('works for the next new chat at once while the first request is still running', async () => {
        await open();
        await press();
        await addTo('next');
        expect(busy()).toBe(false);
        await press();
        expect(useNextChatDocs.getState().ids).toEqual(['a']);
        await addTo('chat');
        expect(busy()).toBe(true);
    });

    it('lists it in the first chat when the PC answered while the next chat was the target', async () => {
        const { chat, asked } = await open();
        await press();
        await addTo('next');
        chat.document_ids = ['a'];
        await act(async () => asked[0]!.answer());
        expect(busy()).toBe(false);
        await addTo('chat');
        await waitFor(() => expect(screen.queryByTestId('doc-attach')).toBeNull());
        expect(screen.getByText('In this chat')).toBeTruthy();
    });

    it('is free again in the first chat after a refusal that arrived while the target was elsewhere', async () => {
        const { asked, attach } = await open();
        await press();
        await addTo('next');
        expect(busy()).toBe(false);
        await act(async () => asked[0]!.refuse(new GaiaApiError(500, 'No room.')));
        await addTo('chat');
        expect(busy()).toBe(false);
        await press();
        expect(attach).toHaveBeenCalledTimes(2);
    });

    it('stops spinning when the PC said yes and the chat’s list never shows it', async () => {
        const { asked, attach } = await open();
        await press();
        await act(async () => asked[0]!.answer());
        await waitFor(() => expect(busy()).toBe(false));
        await press();
        expect(attach).toHaveBeenCalledTimes(2);
    });
});
