// Copyright(C) 2026 Advanced Micro Devices, Inc. All rights reserved.
// SPDX-License-Identifier: MIT

import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { act, fireEvent, render, screen } from '@testing-library/react-native';
import type { ReactNode } from 'react';
import { Platform } from 'react-native';
import { SafeAreaProvider } from 'react-native-safe-area-context';

import { createFakeClient } from '@/api/fake';
import { GaiaClientProvider } from '@/data';
import { translator } from '@/i18n/useT';
import { saveSetting, useSaveFailedStore } from '@/state/saveFailed';
import { ThemeProvider } from '@/ui';

import { ConnectionBanner } from './ConnectionBanner';

jest.mock('expo-router', () => ({ useIsFocused: () => true, useRouter: () => ({ push: jest.fn() }) }));

const t = translator('en');
const describeNative = Platform.OS === 'web' ? describe.skip : describe;

function Wrapper({ children }: { children: ReactNode }) {
    return (
        <QueryClientProvider client={new QueryClient({ defaultOptions: { queries: { retry: false } } })}>
            <GaiaClientProvider client={createFakeClient({})}>
                <SafeAreaProvider initialMetrics={{ frame: { x: 0, y: 0, width: 390, height: 800 }, insets: { top: 0, left: 0, right: 0, bottom: 0 } }}>
                    <ThemeProvider>{children}</ThemeProvider>
                </SafeAreaProvider>
            </GaiaClientProvider>
        </QueryClientProvider>
    );
}

describeNative('a setting that fails to save', () => {
    beforeEach(() => jest.spyOn(console, 'error').mockImplementation(() => undefined));
    afterEach(() => {
        useSaveFailedStore.setState({ retries: {} });
        jest.restoreAllMocks();
    });

    it('shows the banner with Try again, and the retry saves it and clears the banner', async () => {
        let fail = true;
        const write = jest.fn(async () => {
            if (fail) throw new Error('disk full');
        });
        await render(<ConnectionBanner />, { wrapper: Wrapper });
        expect(screen.queryByTestId('banner-save-failed')).toBeNull();
        await act(async () => saveSetting('voice settings', write));
        expect(await screen.findByText(t('mobileApp.settings.saveFailed'))).toBeTruthy();
        expect(console.error).toHaveBeenCalledWith(expect.stringContaining('disk full'));
        fail = false;
        await act(async () => fireEvent.press(screen.getByText(t('msg.tryAgain'))));
        expect(write).toHaveBeenCalledTimes(2);
        expect(screen.queryByTestId('banner-save-failed')).toBeNull();
    });

    it('keeps the banner when the retry fails too', async () => {
        await render(<ConnectionBanner />, { wrapper: Wrapper });
        await act(async () => saveSetting('language', async () => Promise.reject(new Error('nope'))));
        await act(async () => fireEvent.press(screen.getByText(t('msg.tryAgain'))));
        expect(screen.getByTestId('banner-save-failed')).toBeTruthy();
    });
});
