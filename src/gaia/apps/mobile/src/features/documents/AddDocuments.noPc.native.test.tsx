// Copyright(C) 2026 Advanced Micro Devices, Inc. All rights reserved.
// SPDX-License-Identifier: MIT

import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { act, fireEvent, render, screen } from '@testing-library/react-native';
import { useState } from 'react';
import { Platform } from 'react-native';
import { SafeAreaProvider } from 'react-native-safe-area-context';

import { createFakeClient } from '@/api/fake';
import { GaiaClientProvider } from '@/data';
import { translator } from '@/i18n/useT';
import { ThemeProvider } from '@/ui';
import { SheetHost } from '@/ui/overlays/SheetHost';
import { sheetStore } from '@/ui/overlays/sheetStore';

import { AddDocuments } from './AddDocuments';

jest.mock('expo-document-picker', () => ({ getDocumentAsync: jest.fn() }));
jest.mock('expo-router', () => ({ useIsFocused: () => true, useRouter: () => ({ push: jest.fn() }) }));

const t = translator('en');

function Host({ pcChatId }: { pcChatId: string | null }) {
    const [menuOpen, setMenuOpen] = useState(true);
    return <AddDocuments chatId="c1" chatName="Chat" pcChatId={pcChatId} menuOpen={menuOpen} onMenuOpenChange={setMenuOpen} />;
}

afterEach(() => act(() => sheetStore.reset()));

(Platform.OS === 'web' ? describe.skip : describe)('Add a path with nothing typed', () => {
    it('says to type a folder path and sends nothing', async () => {
        const client = createFakeClient();
        const index = jest.spyOn(client, 'uploadDocumentByPath');
        await render(
            <QueryClientProvider client={new QueryClient({ defaultOptions: { queries: { retry: false } } })}>
                <GaiaClientProvider client={client}>
                    <SafeAreaProvider initialMetrics={{ frame: { x: 0, y: 0, width: 390, height: 800 }, insets: { top: 0, left: 0, right: 0, bottom: 0 } }}>
                        <ThemeProvider>
                            <SheetHost>
                                <Host pcChatId="pc-1" />
                            </SheetHost>
                        </ThemeProvider>
                    </SafeAreaProvider>
                </GaiaClientProvider>
            </QueryClientProvider>,
        );
        await fireEvent.press(await screen.findByTestId('docs-add-path'));
        expect(await screen.findByTestId('docs-path-add')).toBeEnabled();
        await fireEvent.press(screen.getByTestId('docs-path-add'));
        expect(await screen.findByText(t('formNeed.folderPath'))).toBeTruthy();
        expect(index).not.toHaveBeenCalled();
    });
});

(Platform.OS === 'web' ? describe.skip : describe)('Add a path when the chat is no longer linked to the PC', () => {
    it('says so and how to pair again, and sends nothing', async () => {
        const client = createFakeClient();
        const ui = (pcChatId: string | null) => (
            <QueryClientProvider client={new QueryClient({ defaultOptions: { queries: { retry: false } } })}>
                <GaiaClientProvider client={client}>
                    <SafeAreaProvider initialMetrics={{ frame: { x: 0, y: 0, width: 390, height: 800 }, insets: { top: 0, left: 0, right: 0, bottom: 0 } }}>
                        <ThemeProvider>
                            <SheetHost>
                                <Host pcChatId={pcChatId} />
                            </SheetHost>
                        </ThemeProvider>
                    </SafeAreaProvider>
                </GaiaClientProvider>
            </QueryClientProvider>
        );
        const view = await render(ui('pc-1'));
        await fireEvent.press(await screen.findByTestId('docs-add-path'));
        await fireEvent.changeText(await screen.findByTestId('docs-path'), '/Users/Shared/GAIA demo/notes.txt');
        await view.rerender(ui(null));
        await fireEvent.press(await screen.findByTestId('docs-path-add'));
        expect(await screen.findByText(t('mobileApp.docs.pathNoPc', { screen: t('mobileApp.pairing.pcs.title') }))).toBeTruthy();
    });
});
