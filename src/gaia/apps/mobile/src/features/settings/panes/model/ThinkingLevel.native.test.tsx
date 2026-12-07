// Copyright(C) 2026 Advanced Micro Devices, Inc. All rights reserved.
// SPDX-License-Identifier: MIT

import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { fireEvent, render, screen, waitFor } from '@testing-library/react-native';
import type { ReactNode } from 'react';
import { Platform } from 'react-native';
import { SafeAreaProvider } from 'react-native-safe-area-context';

import type { ThinkingChoice } from '@/api/client.types';
import { createHttpClient } from '@/api/http';
import { GaiaClientProvider } from '@/data';
import { translator } from '@/i18n/useT';
import { createRecordingFetch, jsonResponse } from '@/test-support/fakeFetch';
import { ThemeProvider } from '@/ui';
import { SheetHost } from '@/ui/overlays/SheetHost';

import { ThinkingLevel } from './ThinkingLevel';

const describeNative = Platform.OS === 'web' ? describe.skip : describe;
const t = translator('en');

const MODEL = 'Gemma-4-E4B-it-GGUF';
const VIEW: ThinkingChoice = { model: MODEL, display_name: 'Gemma 4 E4B', chosen: null, options: ['low', 'medium', 'high'] };

const mount = async (view: ThinkingChoice) => {
    const { fetch, calls } = createRecordingFetch((call) => {
        if (call.method === 'PUT') {
            const level = JSON.parse(call.body!).level;
            return jsonResponse({ ...view, chosen: level, stale: null });
        }
        return jsonResponse(view);
    });
    const client = createHttpClient({ baseUrl: 'http://192.168.1.20:4200', token: null, fetch });
    const queryClient = new QueryClient({ defaultOptions: { queries: { retry: false, gcTime: Infinity } } });
    const wrapper = ({ children }: { children: ReactNode }) => (
        <QueryClientProvider client={queryClient}>
            <GaiaClientProvider client={client}>
                <SafeAreaProvider initialMetrics={{ frame: { x: 0, y: 0, width: 390, height: 800 }, insets: { top: 0, left: 0, right: 0, bottom: 0 } }}>
                    <ThemeProvider>
                        <SheetHost>{children}</SheetHost>
                    </ThemeProvider>
                </SafeAreaProvider>
            </GaiaClientProvider>
        </QueryClientProvider>
    );
    await render(<ThinkingLevel model={MODEL} />, { wrapper });
    return calls;
};

const puts = (calls: Awaited<ReturnType<typeof mount>>) => calls.filter((c) => c.method === 'PUT').map((c) => ({ url: c.url, body: JSON.parse(c.body!) }));

describeNative('Settings > Model > Thinking level', () => {
    it('reads the levels for the model in use and offers Automatic first', async () => {
        const calls = await mount(VIEW);
        await screen.findByTestId('thinking-level');
        expect(calls.find((c) => c.method === 'GET')!.url).toBe(`http://192.168.1.20:4200/api/providers/local/thinking?model=${MODEL}`);
        expect(screen.getByText(/Automatic/)).toBeTruthy();
    });

    it('hidden when the model takes no level', async () => {
        const calls = await mount({ ...VIEW, options: [] });
        await waitFor(() => expect(calls.some((c) => c.method === 'GET')).toBe(true));
        await waitFor(() => expect(screen.queryByTestId('thinking-level')).toBeNull());
        expect(screen.queryByTestId('thinking-stale')).toBeNull();
    });

    it('a pick PUTs the level and shows Saved', async () => {
        const calls = await mount(VIEW);
        await fireEvent.press(await screen.findByTestId('thinking-level'));
        await fireEvent.press(await screen.findByTestId('thinking-level-option-high'));
        await waitFor(() => expect(puts(calls)).toHaveLength(1));
        expect(puts(calls)[0]).toEqual({ url: 'http://192.168.1.20:4200/api/providers/local/thinking', body: { model: MODEL, level: 'high' } });
        expect(await screen.findByText(t('settings.think.saved'))).toBeTruthy();
    });

    it('a stale level is flagged and Reset to Automatic sends a null level', async () => {
        const calls = await mount({ ...VIEW, options: [], stale: 'xhigh' });
        expect(await screen.findByTestId('thinking-stale')).toBeTruthy();
        expect(screen.queryByTestId('thinking-level')).toBeNull();
        await fireEvent.press(screen.getByText(t.bare('settings.think.reset')));
        await waitFor(() => expect(puts(calls)).toHaveLength(1));
        expect(puts(calls)[0]!.body).toEqual({ model: MODEL, level: null });
    });
});
