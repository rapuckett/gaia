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
import { SheetHost } from '@/ui/overlays/SheetHost';

import { ContextCap } from './ContextCap';

const describeNative = Platform.OS === 'web' ? describe.skip : describe;
const t = translator('en');

const MODEL = 'Gemma-4-E4B-it-GGUF';
const VIEW = { max_context_tokens: null as number | null, min: 4096, max: 1048576, options: [8192, 32768, 65536], note: null };
const BASE = 'http://192.168.1.20:4200';

const mount = async (view: typeof VIEW, putFails = false) => {
    const { fetch, calls } = createRecordingFetch((call) => {
        if (call.method === 'PUT') {
            if (putFails) return jsonResponse({ detail: 'The context cap must be between 4,096 and 1,048,576 tokens.' }, 422);
            return jsonResponse({ ...view, max_context_tokens: JSON.parse(call.body!).max_context_tokens });
        }
        return jsonResponse(view);
    });
    const client = createHttpClient({ baseUrl: BASE, token: null, fetch });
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
    await render(<ContextCap model={MODEL} />, { wrapper });
    return calls;
};

const puts = (calls: Awaited<ReturnType<typeof mount>>) => calls.filter((c) => c.method === 'PUT').map((c) => ({ url: c.url, body: JSON.parse(c.body!) }));

describeNative('Settings > Model > Context cap', () => {
    it('reads the cap for the model shown and offers No cap first', async () => {
        const calls = await mount(VIEW);
        await screen.findByTestId('ctx-cap');
        expect(calls.find((c) => c.method === 'GET')!.url).toBe(`${BASE}/api/providers/context-cap?model=${MODEL}`);
        expect(screen.getByText(t('settings.cap.none'))).toBeTruthy();
    });

    it('shows a saved cap as the selection', async () => {
        await mount({ ...VIEW, max_context_tokens: 32768 });
        await screen.findByTestId('ctx-cap');
        expect(screen.queryByText(t('settings.cap.none'))).toBeNull();
        expect(screen.getAllByText(/32K/).length).toBeGreaterThan(0);
    });

    it('a pick PUTs the cap with the model and shows Saved', async () => {
        const calls = await mount(VIEW);
        await fireEvent.press(await screen.findByTestId('ctx-cap'));
        await fireEvent.press(await screen.findByTestId('ctx-cap-option-32768'));
        await waitFor(() => expect(puts(calls)).toHaveLength(1));
        expect(puts(calls)[0]).toEqual({ url: `${BASE}/api/providers/context-cap`, body: { max_context_tokens: 32768, model: MODEL } });
        expect(await screen.findByText(t('settings.cap.saved'))).toBeTruthy();
    });

    it('No cap sends a null cap', async () => {
        const calls = await mount({ ...VIEW, max_context_tokens: 32768 });
        await fireEvent.press(await screen.findByTestId('ctx-cap'));
        await fireEvent.press(await screen.findByTestId('ctx-cap-option-none'));
        await waitFor(() => expect(puts(calls)).toHaveLength(1));
        expect(puts(calls)[0]!.body).toEqual({ max_context_tokens: null, model: MODEL });
    });

    it("shows the PC's reason when it rejects the cap", async () => {
        await mount(VIEW, true);
        await fireEvent.press(await screen.findByTestId('ctx-cap'));
        await fireEvent.press(await screen.findByTestId('ctx-cap-option-8192'));
        expect(await screen.findByText(/must be between 4,096 and 1,048,576/)).toBeTruthy();
        expect(screen.queryByText(t('settings.cap.saved'))).toBeNull();
    });
});
