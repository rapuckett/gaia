// Copyright(C) 2026 Advanced Micro Devices, Inc. All rights reserved.
// SPDX-License-Identifier: MIT

import { act, fireEvent, render, screen, waitFor } from '@testing-library/react-native';
import * as Sharing from 'expo-sharing';

import type { FilePreviewResponse } from '@/api/client.types';
import { GaiaApiError } from '@/api/errors';
import { createFakeClient } from '@/api/fake';
import { GaiaClientProvider } from '@/data/GaiaClientProvider';
import { translator } from '@/i18n/useT';
import { ThemeProvider } from '@/ui';
import { SheetHost } from '@/ui/overlays/SheetHost';
import { sheetStore } from '@/ui/overlays/sheetStore';

import { FilePreview } from './FilePreview';

const mockDelete = jest.fn();
const mockWrite = jest.fn();
jest.mock('expo-file-system', () => ({
    Paths: { cache: 'file:///cache/' },
    Directory: class {
        create() {}
    },
    File: class {
        uri: string;
        exists = true;
        constructor(_folder: unknown, name: string) {
            this.uri = `file:///cache/pc-files/${name}`;
        }
        create() {}
        write(bytes: Uint8Array) {
            mockWrite(this.uri, bytes);
        }
        delete() {
            mockDelete(this.uri);
        }
    },
}));
jest.mock('expo-crypto', () => ({
    CryptoDigestAlgorithm: { SHA256: 'SHA-256' },
    digestStringAsync: jest.fn(async () => 'abc123'),
}));
jest.mock('expo-sharing', () => ({ shareAsync: jest.fn(), isAvailableAsync: jest.fn(async () => true) }));
jest.mock('expo-image', () => ({ Image: () => null }));
jest.mock('react-native-safe-area-context', () => ({ useSafeAreaInsets: () => ({ top: 0, bottom: 0, left: 0, right: 0 }) }));

const t = translator('en');
const NOTES = 'C:\\Users\\me\\notes.txt';
const textPreview = (lines: string[]) => ({ is_text: true, preview_lines: lines, total_lines: lines.length }) as FilePreviewResponse;

describe('FilePreview', () => {
    beforeEach(() => {
        mockDelete.mockClear();
        mockWrite.mockClear();
    });
    // The sheet store outlives a test: a sheet left on it would show first in the next test's host, Share button and all.
    afterEach(() => act(() => sheetStore.reset()));

    it('caches the file under a hashed name, never its path, and deletes it when the preview closes', async () => {
        const client = createFakeClient({ filePreviews: { 'C:\\Users\\me\\secret plans.txt': textPreview(['plan']) } });
        const view = await render(
            <ThemeProvider>
                <GaiaClientProvider client={client}>
                    <FilePreview target={{ kind: 'path', path: 'C:\\Users\\me\\secret plans.txt', sessionId: 's1' }} onClose={() => {}} />
                </GaiaClientProvider>
            </ThemeProvider>,
        );
        await waitFor(() => expect(mockWrite).toHaveBeenCalledTimes(1));
        expect(mockWrite.mock.calls[0]![0]).toBe('file:///cache/pc-files/abc123.txt');
        expect(mockDelete).not.toHaveBeenCalled();
        await view.unmount();
        expect(mockDelete).toHaveBeenCalledWith('file:///cache/pc-files/abc123.txt');
    });

    it("keeps the PC's text off the share-failure sentence, on its own left-to-right line", async () => {
        (Sharing.shareAsync as jest.Mock).mockRejectedValueOnce(new GaiaApiError(500, 'disk full'));
        const client = createFakeClient({ filePreviews: { [NOTES]: textPreview(['hello']) } });
        await render(
            <ThemeProvider>
                <GaiaClientProvider client={client}>
                    <SheetHost>
                        <FilePreview target={{ kind: 'path', path: NOTES, sessionId: 's1' }} onClose={() => {}} />
                    </SheetHost>
                </GaiaClientProvider>
            </ThemeProvider>,
        );
        await fireEvent.press(await screen.findByText(t('cards.share')));

        expect(await screen.findByText(t('mobileApp.error.shareFailed'))).toBeTruthy();
        expect(screen.getByText('500 disk full').props.style).toMatchObject({ writingDirection: 'ltr' });
    });

    describe('a cited document', () => {
        const open = async (docId: string, name: string, content: string | Uint8Array) => {
            const bytes = typeof content === 'string' ? new TextEncoder().encode(content) : content;
            const client = createFakeClient({ fileBytes: { [docId]: bytes } });
            await render(
                <ThemeProvider>
                    <GaiaClientProvider client={client}>
                        <SheetHost>
                            <FilePreview target={{ kind: 'document', docId, name, sessionId: 's1' }} onClose={() => {}} />
                        </SheetHost>
                    </GaiaClientProvider>
                </ThemeProvider>,
            );
        };

        it('shows a .txt document\'s text', async () => {
            await open('d1', 'Q4-budget-review.txt', 'Q4 budget: 1.2M\nHeadcount flat');
            expect(await screen.findByText(/Q4 budget: 1\.2M/)).toBeTruthy();
            expect(screen.queryByText(t('fileBrowser.binary'))).toBeNull();
        });

        it('shows a .md document\'s text', async () => {
            await open('d2', 'notes.md', 'Plain sentence in notes');
            expect(await screen.findByText(/Plain sentence in notes/)).toBeTruthy();
        });

        it('points a .pdf document to Share instead of calling it binary', async () => {
            await open('d3', 'report.pdf', new Uint8Array([37, 80, 68, 70]));
            expect(await screen.findByText(/can't be shown here/)).toBeTruthy();
            expect(screen.queryByText(t('fileBrowser.binary'))).toBeNull();
        });
    });
});
