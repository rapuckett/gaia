// Copyright(C) 2026 Advanced Micro Devices, Inc. All rights reserved.
// SPDX-License-Identifier: MIT

import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { fireEvent, render, screen, waitFor } from '@testing-library/react-native';
import type { ReactNode } from 'react';
import { Platform } from 'react-native';
import { SafeAreaProvider } from 'react-native-safe-area-context';

import { createFakeClient, harnessIn } from '@/api/fake';
import { GaiaApiError } from '@/api/errors';
import { GaiaClientProvider } from '@/data';
import { translator } from '@/i18n/useT';
import { ThemeProvider } from '@/ui';

import { HarnessNotice } from './HarnessNotice';

jest.mock('expo-constants', () => ({ __esModule: true, default: { expoConfig: { version: 'test' } } }));
jest.mock('@/features/settings/openSettings', () => ({ openSettings: jest.fn() }));

const describeNative = Platform.OS === 'web' ? describe.skip : describe;
const t = translator('en');

async function mount(client: ReturnType<typeof createFakeClient>) {
    const wrapper = ({ children }: { children: ReactNode }) => (
        <QueryClientProvider client={new QueryClient({ defaultOptions: { queries: { retry: false }, mutations: { retry: false } } })}>
            <GaiaClientProvider client={client}>
                <SafeAreaProvider initialMetrics={{ frame: { x: 0, y: 0, width: 390, height: 800 }, insets: { top: 0, left: 0, right: 0, bottom: 0 } }}>
                    <ThemeProvider>{children}</ThemeProvider>
                </SafeAreaProvider>
            </GaiaClientProvider>
        </QueryClientProvider>
    );
    await render(<HarnessNotice />, { wrapper });
}

describeNative('the lighter-mode notice', () => {
    it("names the mode on your PC and what is off, and Keep marks it seen", async () => {
        const client = createFakeClient({ harness: harnessIn('light', { notice: true }) });
        await mount(client);
        expect(await screen.findByText(/^GAIA is running in .?Light.? on your PC to save memory\.$/)).toBeTruthy();
        expect(screen.getByText(/^Turned off: .?Memory, Document search, Image reading, Skills, Pictures and sound.?\.$/)).toBeTruthy();
        fireEvent.press(screen.getByTestId('harness-notice-keep'));
        await waitFor(() => expect(screen.queryByTestId('harness-notice')).toBeNull());
        expect(client.harnessCalls).toEqual(['notice']);
    });

    it('Use everything asks for Full, and a refusal stays on the notice in our words', async () => {
        const client = createFakeClient({ harness: harnessIn('light', { notice: true }), harnessError: new GaiaApiError(409, 'busy', undefined, undefined, { status: 'features_chat_busy' }) });
        await mount(client);
        fireEvent.press(await screen.findByText(t('harnessNotice.useAll')));
        expect(await screen.findByText(t('features.error.chatBusy'))).toBeTruthy();
        expect(client.harnessCalls).toEqual([{ mode: 'full', overrides: {} }]);
    });

    it('shows nothing once the notice has been seen', async () => {
        await mount(createFakeClient({ harness: harnessIn('light') }));
        await waitFor(() => expect(screen.queryByTestId('harness-notice')).toBeNull());
        expect(screen.queryByTestId('harness-notice-read-failed')).toBeNull();
    });
});
