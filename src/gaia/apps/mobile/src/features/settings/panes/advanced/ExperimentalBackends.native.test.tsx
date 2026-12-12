// Copyright(C) 2026 Advanced Micro Devices, Inc. All rights reserved.
// SPDX-License-Identifier: MIT

import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { act, fireEvent, render, screen, waitFor } from '@testing-library/react-native';
import { Platform } from 'react-native';
import { SafeAreaProvider } from 'react-native-safe-area-context';

import { createHttpClient } from '@/api/http';
import { GaiaClientProvider } from '@/data';
import { useConnectionStore } from '@/state/connection';
import { createRecordingFetch, jsonResponse, type RecordedCall } from '@/test-support/fakeFetch';
import { ThemeProvider } from '@/ui';
import { SheetHost } from '@/ui/overlays/SheetHost';

import { ModelServerPanel } from './ModelServerPanel';

jest.mock('expo-constants', () => ({
    __esModule: true,
    default: { expoConfig: { version: 'test' } },
}));

// The PC's route: PUT /api/system/model-server/experimental, body {enabled}, answers the model server as it now reads.

const describeNative = Platform.OS === 'web' ? describe.skip : describe;
const BASE = 'http://192.168.1.20:4200';
const CHAT = {
    name: 'Gemma-4-E4B-it-GGUF',
    backend: 'vulkan',
    device: 'gpu',
    recipe: 'llamacpp',
    ctx_size: 65536,
    model_type: 'llm',
};
const server = (on: boolean) => ({
    reachable: true,
    owner: 'gaia',
    version: '10.8.1',
    base_url: 'http://127.0.0.1:13305',
    chat_model: CHAT,
    embedding_model: null,
    loaded_models: [],
    experimental_backends: on,
    available_backends: on
        ? [
              { name: 'vulkan', state: 'installed', tested: true },
              { name: 'rocm', state: 'installed', tested: false },
          ]
        : [{ name: 'vulkan', state: 'installed', tested: true }],
    preferred_backend: 'vulkan',
    default_backend: 'vulkan',
});

async function mount({ refuse = false, pinned = false }: { refuse?: boolean; pinned?: boolean } = {}) {
    let on = false;
    const { fetch, calls } = createRecordingFetch((call) => {
        const url = new URL(call.url);
        if (call.method === 'PUT' && url.pathname === '/api/system/model-server/experimental') {
            if (refuse) return jsonResponse({ detail: 'Not allowed from a phone.' }, 403);
            on = (JSON.parse(call.body ?? '{}') as { enabled: boolean }).enabled;
            return jsonResponse(server(on));
        }
        if (url.pathname === '/api/system/model-server') return jsonResponse(server(on));
        return jsonResponse({ detail: 'unexpected' }, 404);
    });
    useConnectionStore.setState({
        connection: pinned ? ({ baseUrl: BASE, pcId: 'pc-a', pinned: true } as never) : null,
    });
    const client = createHttpClient({ baseUrl: BASE, token: 'tok-1', fetch });
    await render(
        <QueryClientProvider
            client={
                new QueryClient({
                    defaultOptions: { queries: { retry: false, gcTime: 0 } },
                })
            }
        >
            <GaiaClientProvider client={client}>
                <SafeAreaProvider
                    initialMetrics={{
                        frame: { x: 0, y: 0, width: 390, height: 800 },
                        insets: { top: 0, left: 0, right: 0, bottom: 0 },
                    }}
                >
                    <ThemeProvider>
                        <SheetHost>
                            <ModelServerPanel />
                        </SheetHost>
                    </ThemeProvider>
                </SafeAreaProvider>
            </GaiaClientProvider>
        </QueryClientProvider>,
    );
    return { calls };
}

const puts = (calls: RecordedCall[]) => calls.filter((c) => c.method === 'PUT');

describeNative('Experimental backends switch', () => {
    afterEach(() => useConnectionStore.setState({ connection: null }));

    it('is off by default and shows only the backends the server lists, with no tag', async () => {
        const { calls } = await mount();
        await screen.findByTestId('advanced-experimental');
        expect(screen.getByTestId('advanced-experimental').props.accessibilityState?.checked).toBeFalsy();
        expect(screen.queryByText(/· Untested backend/)).toBeNull();
        expect(screen.queryByText('ROCm')).toBeNull();
        expect(puts(calls)).toHaveLength(0);
    });

    it('asks before turning on, sends {enabled: true} once confirmed, then tags the untested backend', async () => {
        const { calls } = await mount();
        await fireEvent.press(await screen.findByTestId('advanced-experimental'));
        expect(await screen.findByText("Offer backends GAIA hasn't tested?")).toBeTruthy();
        expect(puts(calls)).toHaveLength(0);
        await fireEvent.press(screen.getByTestId('advanced-experimental-confirm'));
        await waitFor(() => expect(puts(calls)).toHaveLength(1));
        expect(puts(calls)[0]).toMatchObject({
            url: `${BASE}/api/system/model-server/experimental`,
            body: JSON.stringify({ enabled: true }),
        });
        expect((await screen.findAllByText(/ROCm · Untested backend/)).length).toBeGreaterThan(0);
    });

    it('cancelling the question sends nothing', async () => {
        const { calls } = await mount();
        await fireEvent.press(await screen.findByTestId('advanced-experimental'));
        await fireEvent.press(await screen.findByTestId('advanced-experimental-cancel'));
        await act(async () => {});
        expect(puts(calls)).toHaveLength(0);
    });

    it('turns off without asking', async () => {
        const { calls } = await mount();
        await fireEvent.press(await screen.findByTestId('advanced-experimental'));
        await fireEvent.press(await screen.findByTestId('advanced-experimental-confirm'));
        await screen.findAllByText(/ROCm · Untested backend/);
        await fireEvent.press(screen.getByTestId('advanced-experimental'));
        await waitFor(() => expect(puts(calls)).toHaveLength(2));
        expect(puts(calls)[1]!.body).toBe(JSON.stringify({ enabled: false }));
        expect(screen.queryByTestId('advanced-experimental-confirm')).toBeNull();
    });

    it('shows the PC-only notice when the PC refuses the change', async () => {
        await mount({ refuse: true });
        await fireEvent.press(await screen.findByTestId('advanced-experimental'));
        await fireEvent.press(await screen.findByTestId('advanced-experimental-confirm'));
        expect(await screen.findByTestId('advanced-experimental-pc-only')).toBeTruthy();
    });

    it('stays a working switch on a paired phone, since the route is allowed to a device', async () => {
        await mount({ pinned: true });
        expect(await screen.findByTestId('advanced-experimental')).toBeTruthy();
        expect(screen.queryByTestId('advanced-experimental-pc-only')).toBeNull();
    });
});
