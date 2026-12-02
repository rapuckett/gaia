// Copyright(C) 2026 Advanced Micro Devices, Inc. All rights reserved.
// SPDX-License-Identifier: MIT

import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { fireEvent, render, screen, waitFor } from '@testing-library/react-native';
import { Platform } from 'react-native';
import { SafeAreaProvider } from 'react-native-safe-area-context';

import { GaiaApiError } from '@/api/errors';
import { createFakeClient } from '@/api/fake';
import { GaiaClientProvider } from '@/data';
import { ThemeProvider } from '@/ui';
import { SheetHost } from '@/ui/overlays/SheetHost';

import { RemoveSkillSheet } from './RemoveSkillSheet';

const describeNative = Platform.OS === 'web' ? describe.skip : describe;
const SHEET_WAIT = { timeout: 5000 };

const clients: QueryClient[] = [];
afterEach(() => {
    for (const c of clients.splice(0)) c.clear();
});

function mount(client: ReturnType<typeof createFakeClient>, onClose: () => void) {
    const queryClient = new QueryClient({ defaultOptions: { queries: { retry: false, gcTime: Infinity }, mutations: { retry: false, gcTime: Infinity } } });
    clients.push(queryClient);
    return render(
        <QueryClientProvider client={queryClient}>
            <GaiaClientProvider client={client}>
                <SafeAreaProvider initialMetrics={{ frame: { x: 0, y: 0, width: 390, height: 800 }, insets: { top: 0, left: 0, right: 0, bottom: 0 } }}>
                    <ThemeProvider>
                        <SheetHost>
                            <RemoveSkillSheet name="meeting-notes" onClose={onClose} />
                        </SheetHost>
                    </ThemeProvider>
                </SafeAreaProvider>
            </GaiaClientProvider>
        </QueryClientProvider>,
    );
}

describeNative('RemoveSkillSheet', () => {
    it('deletes the named skill and closes', async () => {
        const client = createFakeClient({});
        const onClose = jest.fn();
        await mount(client, onClose);
        fireEvent.press(await screen.findByTestId('skill-remove-confirm', {}, SHEET_WAIT));
        await waitFor(() => expect(client.skillsRemoved).toEqual(['meeting-notes']));
        await waitFor(() => expect(onClose).toHaveBeenCalled());
    });

    it('keeps the sheet open on a failure, with the PC text on a detail line and Try again', async () => {
        const client = createFakeClient({ skillRemoveError: new GaiaApiError(500, 'Permission denied') });
        const onClose = jest.fn();
        await mount(client, onClose);
        fireEvent.press(await screen.findByTestId('skill-remove-confirm', {}, SHEET_WAIT));
        expect(await screen.findByText('Permission denied', {}, SHEET_WAIT)).toBeTruthy();
        expect(screen.getByText(/Couldn.t remove .*meeting-notes/)).toBeTruthy();
        expect(screen.getByText('Try again')).toBeTruthy();
        expect(onClose).not.toHaveBeenCalled();
    }, 15000);
});
