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

import { VisionSetting } from './VisionSetting';

const describeNative = Platform.OS === 'web' ? describe.skip : describe;
const t = translator('en');
const BASE = 'http://192.168.1.20:4200';

const entry = (id: string, name: string, over: Record<string, unknown> = {}) => ({ id, name, roles: ['chat'], downloaded: true, reads_images: false, ...over });
const plan = (vision: string | null, chatReads = true) => ({
    chat_model: { id: 'chat', user_set: false, size_gb: 1, downloaded: true },
    vision_model: vision,
    catalog: [
        entry('chat', 'Chat model', { reads_images: chatReads }),
        entry('qwen', 'Qwen Vision', { roles: ['chat', 'vision'], reads_images: true }),
        entry('lemonade-label', 'Labelled only', { vision_label: true }),
        entry('not-here', 'Not downloaded', { reads_images: true, downloaded: false }),
    ],
});

const mount = async (current: ReturnType<typeof plan>, postStatus = 200) => {
    const { fetch, calls } = createRecordingFetch((call) => {
        if (call.method === 'POST') {
            if (postStatus !== 200) return jsonResponse({ detail: 'Change this on the PC running GAIA.' }, postStatus);
            return jsonResponse({ ...current, vision_model: JSON.parse(call.body!).model_id });
        }
        return jsonResponse(current);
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
    await render(<VisionSetting />, { wrapper });
    return calls;
};

const posts = (calls: Awaited<ReturnType<typeof mount>>) => calls.filter((c) => c.method === 'POST').map((c) => ({ url: c.url, body: JSON.parse(c.body!) }));

describeNative('Settings > Image creation > Reading images', () => {
    it('offers only downloaded tested models, with the saved one selected', async () => {
        await mount(plan('qwen'));
        await fireEvent.press(await screen.findByTestId('vision-model'));
        expect(await screen.findByTestId('vision-model-option-qwen')).toBeTruthy();
        expect(screen.queryByTestId('vision-model-option-lemonade-label')).toBeNull();
        expect(screen.queryByTestId('vision-model-option-not-here')).toBeNull();
        expect(screen.queryByTestId('vision-model-option-chat')).toBeNull();
    });

    it('Chosen by GAIA POSTs a null model', async () => {
        const calls = await mount(plan('qwen', false));
        await fireEvent.press(await screen.findByTestId('vision-model'));
        await fireEvent.press(await screen.findByTestId('vision-model-option-'));
        await waitFor(() => expect(posts(calls)).toHaveLength(1));
        expect(posts(calls)[0]).toEqual({ url: `${BASE}/api/setup/vision-model`, body: { model_id: null } });
        expect(screen.getAllByText(t('settings.vision.auto')).length).toBeGreaterThan(0);
    });

    it('a refused phone sees the PC-only note', async () => {
        await mount(plan(null), 403);
        await fireEvent.press(await screen.findByTestId('vision-model'));
        await fireEvent.press(await screen.findByTestId('vision-model-option-qwen'));
        expect(await screen.findByTestId('vision-pc-only')).toBeTruthy();
    });
});
