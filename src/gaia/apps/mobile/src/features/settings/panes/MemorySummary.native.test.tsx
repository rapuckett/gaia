// Copyright(C) 2026 Advanced Micro Devices, Inc. All rights reserved.
// SPDX-License-Identifier: MIT

import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { fireEvent, render, screen, waitFor } from '@testing-library/react-native';
import type { ReactNode } from 'react';
import { Platform } from 'react-native';
import { SafeAreaProvider } from 'react-native-safe-area-context';

import { createHttpClient } from '@/api/http';
import { GaiaClientProvider } from '@/data';
import { translator } from '@/i18n/useT';
import { createRecordingFetch, jsonResponse } from '@/test-support/fakeFetch';
import { ThemeProvider } from '@/ui';

import MemorySummary from './MemorySummary';

const describeNative = Platform.OS === 'web' ? describe.skip : describe;
const t = translator('en');

const SETTINGS = { history_compaction: true, history_compaction_locked: false, history_compaction_light: false };

const mount = async (settings: typeof SETTINGS) => {
    const { fetch, calls } = createRecordingFetch((call) =>
        jsonResponse(call.method === 'PUT' ? { ...settings, ...JSON.parse(call.body!) } : settings),
    );
    const client = createHttpClient({ baseUrl: 'http://192.168.1.20:4200', token: null, fetch });
    const queryClient = new QueryClient({ defaultOptions: { queries: { retry: false, gcTime: Infinity } } });
    const wrapper = ({ children }: { children: ReactNode }) => (
        <QueryClientProvider client={queryClient}>
            <GaiaClientProvider client={client}>
                <SafeAreaProvider initialMetrics={{ frame: { x: 0, y: 0, width: 390, height: 800 }, insets: { top: 0, left: 0, right: 0, bottom: 0 } }}>
                    <ThemeProvider>{children}</ThemeProvider>
                </SafeAreaProvider>
            </GaiaClientProvider>
        </QueryClientProvider>
    );
    await render(<MemorySummary />, { wrapper });
    return calls;
};

const puts = (calls: Awaited<ReturnType<typeof mount>>) => calls.filter((c) => c.method === 'PUT').map((c) => ({ url: c.url, body: JSON.parse(c.body!) }));

describeNative('Settings > Memory > Summarize long chats', () => {
    it('turning it off PUTs history_compaction to /api/settings', async () => {
        const calls = await mount(SETTINGS);
        await screen.findByText(t('settings.memory.summarize'));
        await waitFor(() => expect(screen.getByTestId('memory-summarize').props.accessibilityState?.checked).toBe(true));
        await fireEvent.press(screen.getByTestId('memory-summarize'));
        await waitFor(() => expect(puts(calls)).toHaveLength(1));
        expect(puts(calls)[0]).toEqual({ url: 'http://192.168.1.20:4200/api/settings', body: { history_compaction: false } });
    });

    it('Light mode shows the note', async () => {
        await mount({ ...SETTINGS, history_compaction_light: true });
        expect(await screen.findByTestId('memory-summarize-light')).toBeTruthy();
        expect(screen.getByText(t('settings.memory.summarizeLight'))).toBeTruthy();
        expect(screen.queryByTestId('memory-summarize-locked')).toBeNull();
    });

    it('locked by the environment variable: disabled, shows the note, sends nothing', async () => {
        const calls = await mount({ ...SETTINGS, history_compaction_locked: true });
        expect(await screen.findByTestId('memory-summarize-locked')).toBeTruthy();
        const row = screen.getByTestId('memory-summarize');
        expect(row.props.accessibilityState?.disabled ?? row.props['aria-disabled']).toBe(true);
        await fireEvent.press(row);
        expect(puts(calls)).toEqual([]);
    });
});
