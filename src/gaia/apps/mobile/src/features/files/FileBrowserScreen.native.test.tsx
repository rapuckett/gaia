// Copyright(C) 2026 Advanced Micro Devices, Inc. All rights reserved.
// SPDX-License-Identifier: MIT

import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { fireEvent, render, screen, waitFor, within } from '@testing-library/react-native';
import type { ReactNode } from 'react';
import { SafeAreaProvider } from 'react-native-safe-area-context';

import { isolate } from '@webui/i18n/registry';
import { translator } from '@webui/i18n/translator';

import type { GaiaClient } from '@/api/client.types';
import { GaiaConsentDeclinedError } from '@/api/errors';
import { GaiaClientProvider } from '@/data';
import { ThemeProvider } from '@/ui';

import { atFontScale } from '@/test-support/fontScale';
import { fileBrowserScene, FILE_BROWSER_START } from './devScenes';
import { FileBrowserScreen } from './FileBrowserScreen';
import { Platform } from 'react-native';

const t = translator('en');

jest.mock('expo-constants', () => ({ __esModule: true, default: { expoConfig: { version: 'test' } } }));
jest.mock('expo-image', () => ({ Image: () => null }));

function mount(onAsk: (prompt: string) => boolean, scene: 'folder' | 'askPartial' = 'folder', change: Partial<GaiaClient> = {}) {
    const queryClient = new QueryClient({ defaultOptions: { queries: { retry: false } } });
    const client = { ...fileBrowserScene(scene), ...change };
    const wrap = ({ children }: { children: ReactNode }) => (
        <QueryClientProvider client={queryClient}>
            <GaiaClientProvider client={client}>
                <SafeAreaProvider initialMetrics={{ frame: { x: 0, y: 0, width: 390, height: 800 }, insets: { top: 0, left: 0, right: 0, bottom: 0 } }}>
                    <ThemeProvider>{children}</ThemeProvider>
                </SafeAreaProvider>
            </GaiaClientProvider>
        </QueryClientProvider>
    );
    return render(<FileBrowserScreen chatId="chat-1" onClose={() => {}} onAsk={onAsk} initial={FILE_BROWSER_START[scene]} />, { wrapper: wrap });
}

const describeNative = Platform.OS === 'web' ? describe.skip : describe;

describeNative('FileBrowserScreen names at large text', () => {
    afterEach(() => jest.restoreAllMocks());

    it('shows a folder’s name whole, and a file’s on two lines', async () => {
        atFontScale(3.1);
        await mount(() => true);
        const folder = await screen.findByText(/^.?Reports.?$/);
        expect(folder.props.numberOfLines).toBeUndefined();
        expect((await screen.findByText(/^.?q3-board\.pdf.?$/)).props.numberOfLines).toBe(2);
    });
});

describeNative('FileBrowserScreen selection bar', () => {
    it('stays disabled until a file is picked, then asks GAIA with the localized prompt naming the file', async () => {
        const onAsk = jest.fn(() => true);
        await mount(onAsk);
        const ask = await screen.findByLabelText(t('fileBrowser.askGaia'));
        const library = screen.getByLabelText(t('fileBrowser.addToLibrary'));
        expect(ask).toBeDisabled();
        expect(library).toBeDisabled();

        fireEvent.press(await screen.findByLabelText(t('fileBrowser.selectAria', { name: 'q3-board.pdf' })));
        await waitFor(() => expect(screen.getByLabelText(t('fileBrowser.askGaia'))).toBeEnabled());
        fireEvent.press(screen.getByLabelText(t('fileBrowser.askGaia')));

        await waitFor(() => expect(onAsk).toHaveBeenCalledWith(t('mobileApp.files.askOne', { name: 'q3-board.pdf' })));
    });

    it('asks with only the files that were added and says how many were left out', async () => {
        const onAsk = jest.fn(() => true);
        await mount(onAsk, 'askPartial');
        expect(await screen.findByText(t.plural('fileBrowser.someFailed', 1))).toBeTruthy();
        expect(onAsk).toHaveBeenCalledWith(t('mobileApp.files.askOne', { name: 'q3-board.pdf' }));
    });

    it('says the files were not added after Cancel on the cloud question, and asks nothing', async () => {
        const onAsk = jest.fn(() => true);
        const attachDocument = jest.fn();
        await mount(onAsk, 'askPartial', { uploadDocumentByPath: () => Promise.reject(new GaiaConsentDeclinedError('file')), attachDocument });
        expect(await screen.findByText(t('mobileApp.cloudConsent.fileStopped'))).toBeTruthy();
        expect(onAsk).not.toHaveBeenCalled();
        expect(attachDocument).not.toHaveBeenCalled();
    });

    it('names what was added and what was not when Cancel came partway, and asks nothing', async () => {
        const onAsk = jest.fn(() => true);
        const uploadDocumentByPath = jest
            .fn()
            .mockResolvedValueOnce({ id: 'd1', filename: 'first.pdf', indexing_status: 'complete' })
            .mockRejectedValue(new GaiaConsentDeclinedError('file'));
        await mount(onAsk, 'askPartial', { uploadDocumentByPath, attachDocument: jest.fn(async () => undefined) as never });
        expect(await screen.findByText(/^Added: .*first\.pdf.*\. Not added: .+\.$/)).toBeTruthy();
        expect(screen.queryByText(t('mobileApp.cloudConsent.fileStopped'))).toBeNull();
        expect(onAsk).not.toHaveBeenCalled();
    });
});

describeNative('FileBrowserScreen taps that cannot act', () => {
    it('pressing Return in an empty search says to type a file name', async () => {
        await mount(() => true);
        const field = await screen.findByPlaceholderText(t.bare('fileBrowser.searchPlaceholder'));
        fireEvent(field, 'submitEditing');
        expect(await screen.findByText(t('mobileApp.files.typeName'))).toBeTruthy();
    });

    it('tapping a file type GAIA cannot read says why it cannot be added', async () => {
        await mount(() => true);
        fireEvent.press(await screen.findByText('holiday.mov'));
        expect(await screen.findByText(t('mobileApp.files.cantAdd', { name: isolate('holiday.mov', 'ltr') }))).toBeTruthy();
    });
});

describeNative('FileBrowserScreen at large text', () => {
    afterEach(() => jest.restoreAllMocks());

    const footer = () => within(screen.getByTestId('screen-footer'));

    it('pins the two buttons only while something is selected, and shows them once', async () => {
        atFontScale(3.1);
        const onAsk = jest.fn(() => true);
        await mount(onAsk);
        const row = await screen.findByLabelText(t('fileBrowser.selectAria', { name: 'q3-board.pdf' }));
        expect(screen.getByLabelText(t('fileBrowser.askGaia'))).toBeDisabled();
        expect(footer().queryByLabelText(t('fileBrowser.askGaia'))).toBeNull();

        fireEvent.press(row);
        await waitFor(() => expect(footer().getByLabelText(t('fileBrowser.askGaia'))).toBeEnabled());
        expect(footer().getByLabelText(t('fileBrowser.addToLibrary'))).toBeEnabled();
        await waitFor(() => expect(screen.getAllByLabelText(t('fileBrowser.askGaia'))).toHaveLength(1));

        fireEvent.press(screen.getByLabelText(t('fileBrowser.selectAria', { name: 'q3-board.pdf' })));
        await waitFor(() => expect(footer().queryByLabelText(t('fileBrowser.askGaia'))).toBeNull());
        expect(screen.getByLabelText(t('fileBrowser.askGaia'))).toBeDisabled();
    });

    it('keeps the answer to a tap in view under the list', async () => {
        atFontScale(3.1);
        await mount(() => true);
        fireEvent.press(await screen.findByText('holiday.mov'));
        expect(await footer().findByText(t('mobileApp.files.cantAdd', { name: isolate('holiday.mov', 'ltr') }))).toBeTruthy();
    });
});
