// Copyright(C) 2026 Advanced Micro Devices, Inc. All rights reserved.
// SPDX-License-Identifier: MIT

import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { render, screen } from '@testing-library/react-native';
import type { ReactNode } from 'react';
import { Platform } from 'react-native';
import { SafeAreaProvider } from 'react-native-safe-area-context';

import { createHttpClient } from '@/api/http';
import { GaiaClientProvider } from '@/data';
import { translator } from '@/i18n/useT';
import { createRecordingFetch, jsonResponse } from '@/test-support/fakeFetch';
import { ThemeProvider } from '@/ui';

import { PrivacyRetention } from './PrivacyRetention';

const describeNative = Platform.OS === 'web' ? describe.skip : describe;
const t = translator('en');

async function mount(days: number) {
    const { fetch, calls } = createRecordingFetch((call) => (new URL(call.url).pathname === '/api/settings/chat-retention' ? jsonResponse({ days }) : jsonResponse({}, 404)));
    const client = createHttpClient({ baseUrl: 'http://192.168.1.20:4200', token: null, fetch });
    const wrapper = ({ children }: { children: ReactNode }) => (
        <QueryClientProvider client={new QueryClient({ defaultOptions: { queries: { retry: false } } })}>
            <GaiaClientProvider client={client}>
                <SafeAreaProvider initialMetrics={{ frame: { x: 0, y: 0, width: 390, height: 800 }, insets: { top: 0, left: 0, right: 0, bottom: 0 } }}>
                    <ThemeProvider>{children}</ThemeProvider>
                </SafeAreaProvider>
            </GaiaClientProvider>
        </QueryClientProvider>
    );
    await render(<PrivacyRetention initialOpen />, { wrapper });
    return calls;
}

describeNative('Settings › Privacy › Delete old chats', () => {
    it('shows the PC\'s setting as text, with no control and no write', async () => {
        const calls = await mount(90);
        expect(await screen.findByText(new RegExp(`${t('settings.retention.enable')} .*90 ${t('settings.retention.daysUnit')}`))).toBeTruthy();
        expect(screen.getByText(t('settings.retention.hint'))).toBeTruthy();
        expect(screen.queryByRole('switch')).toBeNull();
        expect(screen.queryByRole('button', { name: t('settings.advanced.save') })).toBeNull();
        expect(calls.filter((c) => c.method && c.method !== 'GET')).toEqual([]);
    });

    it('says Off when the PC keeps every chat', async () => {
        await mount(0);
        expect((await screen.findByTestId('retention-value')).props.children).toBe(t('mobileApp.settings.off'));
    });
});
