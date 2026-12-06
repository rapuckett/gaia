// Copyright(C) 2026 Advanced Micro Devices, Inc. All rights reserved.
// SPDX-License-Identifier: MIT

import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { fireEvent, render, screen, waitFor } from '@testing-library/react-native';
import type { ReactNode } from 'react';
import { Platform } from 'react-native';
import { SafeAreaProvider } from 'react-native-safe-area-context';

import type { HarnessView } from '@/api/client.types';
import { harnessIn } from '@/api/fake';
import { createHttpClient } from '@/api/http';
import { GaiaClientProvider } from '@/data';
import { translator } from '@/i18n/useT';
import { createRecordingFetch, jsonResponse } from '@/test-support/fakeFetch';
import { ThemeProvider } from '@/ui';
import { SheetHost } from '@/ui/overlays/SheetHost';

import Features from './Features';

jest.mock('expo-constants', () => ({ __esModule: true, default: { expoConfig: { version: 'test' } } }));

const describeNative = Platform.OS === 'web' ? describe.skip : describe;
const t = translator('en');

async function mount(view: HarnessView, put: () => ReturnType<typeof jsonResponse> = () => jsonResponse(view)) {
    const { fetch, calls } = createRecordingFetch((call) => (call.method === 'PUT' ? put() : jsonResponse(view)));
    const client = createHttpClient({ baseUrl: 'http://192.168.1.20:4200', token: null, fetch });
    const wrapper = ({ children }: { children: ReactNode }) => (
        <QueryClientProvider client={new QueryClient({ defaultOptions: { queries: { retry: false }, mutations: { retry: false } } })}>
            <GaiaClientProvider client={client}>
                <SafeAreaProvider initialMetrics={{ frame: { x: 0, y: 0, width: 390, height: 800 }, insets: { top: 0, left: 0, right: 0, bottom: 0 } }}>
                    <ThemeProvider>
                        <SheetHost>{children}</SheetHost>
                    </ThemeProvider>
                </SafeAreaProvider>
            </GaiaClientProvider>
        </QueryClientProvider>
    );
    await render(<Features />, { wrapper });
    await screen.findByTestId('features-modes');
    return () => calls.filter((c) => c.method === 'PUT').map((c) => ({ path: new URL(c.url).pathname, body: JSON.parse(c.body!) }));
}

describeNative('Settings › Features', () => {
    it("says why Automatic picked its mode with your PC's memory, and picking a mode sends it with no overrides", async () => {
        const puts = await mount(harnessIn('light'));
        expect(screen.getByText(/Light on your PC, which has .*16 GB.* of memory\./)).toBeTruthy();
        fireEvent.press(screen.getByText(t('features.mode.balanced.name')));
        await waitFor(() => expect(puts()).toEqual([{ path: '/api/harness', body: { mode: 'balanced', overrides: {} } }]));
    });

    it('keeps Automatic when a part is switched, sending the part as an override of the mode in effect', async () => {
        const puts = await mount(harnessIn('light'));
        fireEvent.press(screen.getByText(t('features.customize')));
        fireEvent.press(await screen.findByTestId('features-part-web'));
        await waitFor(() => expect(puts()).toEqual([{ path: '/api/harness', body: { mode: 'auto', overrides: { web: false } } }]));
    });

    it("tells a refused change in our words, not the PC's", async () => {
        const refusal = { detail: { status: 'features_chat_busy', message: 'GAIA is answering in a chat.' } };
        await mount(harnessIn('light'), () => jsonResponse(refusal, 409));
        fireEvent.press(screen.getByText(t('features.mode.full.name')));
        expect(await screen.findByText(t('features.error.chatBusy'))).toBeTruthy();
        expect(screen.queryByText(/GAIA is answering in a chat/)).toBeNull();
    });

    it('selects the pressed mode with a spinner before the PC answers, and goes back when the change fails', async () => {
        let answer!: (r: ReturnType<typeof jsonResponse>) => void;
        const held = new Promise<ReturnType<typeof jsonResponse>>((resolve) => (answer = resolve));
        await mount(harnessIn('light'), () => held as never);
        const full = () => screen.getByTestId('features-modes-option-full');
        expect(full()).not.toBeChecked();
        fireEvent.press(full());
        await waitFor(() => expect(full()).toBeChecked());
        expect(full()).toBeBusy();
        expect(screen.getByTestId('features-modes-option-auto')).not.toBeChecked();
        answer(jsonResponse({ detail: { status: 'features_chat_busy', message: 'busy' } }, 409));
        expect(await screen.findByText(t('features.error.chatBusy'))).toBeTruthy();
        await waitFor(() => expect(screen.getByTestId('features-modes-option-auto')).toBeChecked());
        expect(full()).not.toBeChecked();
        expect(full()).not.toBeBusy();
    });
});
