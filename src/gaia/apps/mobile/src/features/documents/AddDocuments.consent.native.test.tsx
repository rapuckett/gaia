// Copyright(C) 2026 Advanced Micro Devices, Inc. All rights reserved.
// SPDX-License-Identifier: MIT

import AsyncStorage from '@react-native-async-storage/async-storage';
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { act, fireEvent, render, screen } from '@testing-library/react-native';
import { useState } from 'react';
import { Platform } from 'react-native';
import { SafeAreaProvider } from 'react-native-safe-area-context';

import { GaiaApiError } from '@/api/errors';
import { createFakeClient } from '@/api/fake';
import { GaiaClientProvider } from '@/data';
import { withCloudConsent } from '@/features/cloud-consent/guard';
import { translator } from '@/i18n/useT';
import { resetCloudConsentForTest } from '@/state/cloudConsent';
import { answerConsent, useCloudConsentPrompt } from '@/state/cloudConsentPrompt';
import { useConnectionStore } from '@/state/connection';
import { ThemeProvider } from '@/ui';
import { SheetHost } from '@/ui/overlays/SheetHost';
import { sheetStore } from '@/ui/overlays/sheetStore';

import { AddDocuments } from './AddDocuments';

jest.mock('@/platform/pickers', () => ({
    pickPhotos: async () => [{ name: 'a.jpg', uri: 'file:///a.jpg', size: 1, mimeType: 'image/jpeg' }],
    pickDocuments: async () => ['a.pdf', 'b.pdf', 'c.pdf'].map((name) => ({ name, uri: `file:///${name}`, size: 1, mimeType: 'application/pdf' })),
}));
jest.mock('expo-router', () => ({ useIsFocused: () => true, useRouter: () => ({ push: jest.fn() }) }));

const t = translator('en');

function Host() {
    const [menuOpen, setMenuOpen] = useState(true);
    return <AddDocuments chatId="c1" chatName="Chat" pcChatId="c1" menuOpen={menuOpen} onMenuOpenChange={setMenuOpen} />;
}

async function mount() {
    await AsyncStorage.clear();
    resetCloudConsentForTest();
    useConnectionStore.setState({ connection: { baseUrl: 'https://pc', pcId: 'pc-1' } });
    const base = createFakeClient();
    const doc = { id: 'd', filename: 'a.pdf', indexing_status: 'complete' };
    const upload = jest.spyOn(base, 'uploadDocument').mockResolvedValue(doc as never);
    const byPath = jest.spyOn(base, 'uploadDocumentByPath').mockRejectedValue(new GaiaApiError(400, 'folder', undefined, undefined, { status: 'is_folder' }));
    const browse = jest.spyOn(base, 'browseFiles');
    const folder = jest.spyOn(base, 'indexFolder').mockResolvedValue({ indexed: 1, failed: 0, documents: [doc], errors: [] } as never);
    const attach = jest.spyOn(base, 'attachDocument').mockResolvedValue(undefined);
    const active = jest.spyOn(base, 'getActiveModel').mockResolvedValue({ provider: 'local', model: 'Qwen4', remote: false, inference_remote: false } as never);
    await render(
        <QueryClientProvider client={new QueryClient({ defaultOptions: { queries: { retry: false } } })}>
            <GaiaClientProvider client={withCloudConsent(base, 'pc-1')}>
                <SafeAreaProvider initialMetrics={{ frame: { x: 0, y: 0, width: 390, height: 800 }, insets: { top: 0, left: 0, right: 0, bottom: 0 } }}>
                    <ThemeProvider>
                        <SheetHost>
                            <Host />
                        </SheetHost>
                    </ThemeProvider>
                </SafeAreaProvider>
            </GaiaClientProvider>
        </QueryClientProvider>,
    );
    return { upload, byPath, browse, folder, attach, active };
}

const settle = () => act(async () => { for (let i = 0; i < 6; i++) await new Promise((resolve) => setTimeout(resolve, 5)); });
const asks = () => useCloudConsentPrompt.getState().asks;
const answer = async (go: boolean) => {
    await act(async () => answerConsent(asks()[0]!.key, go));
    await settle();
};

(Platform.OS === 'web' ? describe.skip : describe)("adding files when the PC can't say who reads their images", () => {
    afterEach(() => act(() => sheetStore.reset()));

    it('asks once for the files picked together, then adds them all', async () => {
        const { upload } = await mount();
        await fireEvent.press(await screen.findByTestId('docs-add-file'));
        await settle();
        expect(asks()).toHaveLength(1);
        expect(asks()[0]!.adding).toBe('files');
        expect(upload).not.toHaveBeenCalled();
        await answer(true);
        expect(asks()).toEqual([]);
        expect(upload).toHaveBeenCalledTimes(3);
    });

    it('knows when it is one file', async () => {
        await mount();
        await fireEvent.press(await screen.findByTestId('docs-add-photos'));
        await settle();
        expect(asks()[0]!.adding).toBe('file');
        await answer(false);
    });

    it('Cancel adds none of them, asks no more, and says so', async () => {
        const { upload, attach } = await mount();
        await fireEvent.press(await screen.findByTestId('docs-add-file'));
        await settle();
        await answer(false);
        expect(asks()).toEqual([]);
        expect(await screen.findByText(t('mobileApp.cloudConsent.fileStopped'))).toBeTruthy();
        expect(upload).not.toHaveBeenCalled();
        expect(attach).not.toHaveBeenCalled();
    });

    it('says what was added and what was not when the model changes partway and the answer is Cancel', async () => {
        const { upload, active } = await mount();
        // The first file goes to a PC that reads images itself; then someone picks a cloud model there.
        active.mockResolvedValueOnce({ provider: 'local', model: 'Qwen4', remote: false, inference_remote: false, images_remote: false } as never);
        active.mockResolvedValue({ provider: 'fireworks', model: 'fireworks.glm', provider_name: 'Fireworks AI', remote: true, inference_remote: true, images_remote: true, images_provider: 'fireworks', images_provider_name: 'Fireworks AI' } as never);
        await fireEvent.press(await screen.findByTestId('docs-add-file'));
        await settle();
        expect(upload).toHaveBeenCalledTimes(1);
        expect(asks()).toHaveLength(1);
        await answer(false);
        expect(asks()).toEqual([]);
        expect(upload).toHaveBeenCalledTimes(1);
        expect(await screen.findByText(/^Added: .*a\.pdf.*\. Not added: .*b\.pdf.*c\.pdf.*\.$/)).toBeTruthy();
        expect(screen.queryByText(t('mobileApp.cloudConsent.fileStopped'))).toBeNull();
    });

    it('never says nothing was sent when an earlier file went and then failed', async () => {
        const { upload, active } = await mount();
        active.mockResolvedValueOnce({ provider: 'local', model: 'Qwen4', remote: false, inference_remote: false, images_remote: false } as never);
        upload.mockResolvedValueOnce({ id: 'd', filename: 'a.pdf', indexing_status: 'failed', error_kind: 'corrupted' } as never);
        await fireEvent.press(await screen.findByTestId('docs-add-file'));
        await settle();
        await answer(false);
        expect(upload).toHaveBeenCalledTimes(1);
        expect(await screen.findByText(/^Not added: .*a\.pdf.*b\.pdf.*c\.pdf.*\.$/)).toBeTruthy();
        expect(screen.queryByText(t('mobileApp.cloudConsent.fileStopped'))).toBeNull();
    });

    it('asks once for a typed path that turns out to be a folder', async () => {
        const { byPath, browse, folder } = await mount();
        browse.mockResolvedValue({ entries: [] } as never);
        await fireEvent.press(await screen.findByTestId('docs-add-path'));
        await fireEvent.changeText(await screen.findByTestId('docs-path'), '/Users/Shared/reports');
        await fireEvent.press(await screen.findByTestId('docs-path-add'));
        await settle();
        expect(asks()[0]!.adding).toBe('folder');
        await answer(true);
        expect(asks()).toEqual([]);
        expect([byPath.mock.calls.length, folder.mock.calls.length]).toEqual([1, 1]);
    });

    it('asks about a typed folder as a folder, with its subfolders when chosen, for a cloud provider too', async () => {
        const { browse, active } = await mount();
        active.mockResolvedValue({ provider: 'fireworks', model: 'fireworks.glm', provider_name: 'Fireworks AI', remote: true, inference_remote: true } as never);
        browse.mockResolvedValue({ entries: [] } as never);
        await fireEvent.press(await screen.findByTestId('docs-add-path'));
        await fireEvent.press(await screen.findByTestId('docs-path-subfolders'));
        await fireEvent.changeText(await screen.findByTestId('docs-path'), '/Users/Shared/reports');
        await fireEvent.press(await screen.findByTestId('docs-path-add'));
        await settle();
        expect(asks()[0]).toMatchObject({ adding: 'folder', byPath: true, subfolders: true });
        await answer(false);
    });
});
