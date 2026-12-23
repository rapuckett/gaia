// Copyright(C) 2026 Advanced Micro Devices, Inc. All rights reserved.
// SPDX-License-Identifier: MIT

import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { fireEvent, render, screen, waitFor, within } from '@testing-library/react-native';
import { Platform } from 'react-native';
import { SafeAreaProvider } from 'react-native-safe-area-context';

import { createFakeClient } from '@/api/fake';
import { GaiaApiError } from '@/api/errors';
import { GaiaClientProvider } from '@/data';
import { GPU } from '@/features/setup/devScenes';
import { ThemeProvider } from '@/ui';

import { translator } from '@/i18n/useT';

import { GpuMemory } from './GpuMemory';

const describeNative = Platform.OS === 'web' ? describe.skip : describe;

describeNative('GpuMemory', () => {
    it('shows the GPU and CPU legends as separate Text nodes so each keeps its own direction', async () => {
        const client = createFakeClient({ gpuMemory: GPU });
        const queryClient = new QueryClient({ defaultOptions: { queries: { retry: false } } });
        await render(
            <QueryClientProvider client={queryClient}>
                <GaiaClientProvider client={client}>
                    <SafeAreaProvider initialMetrics={{ frame: { x: 0, y: 0, width: 390, height: 800 }, insets: { top: 0, left: 0, right: 0, bottom: 0 } }}>
                        <ThemeProvider><GpuMemory /></ThemeProvider>
                    </SafeAreaProvider>
                </GaiaClientProvider>
            </QueryClientProvider>,
        );
        await fireEvent.press(await screen.findByTestId('gpu-memory-toggle'));
        const row = await screen.findByTestId('gpu-memory-split');
        expect(within(row).getByText(/^GPU .*16.*$/)).toBeTruthy();
        expect(within(row).getByText(/^CPU .*112.*$/)).toBeTruthy();
        expect(within(row).getByText('·')).toBeTruthy();
        queryClient.clear();
    });

    it('Apply with no size picked says to choose one above the list, and the first pick clears it', async () => {
        const client = createFakeClient({ gpuMemory: { ...GPU, os: 'linux', method: 'apply', revert: { available: false, previous_setting_gb: null } } });
        const apply = jest.spyOn(client, 'applyGpuMemory');
        const queryClient = new QueryClient({ defaultOptions: { queries: { retry: false } } });
        await render(
            <QueryClientProvider client={queryClient}>
                <GaiaClientProvider client={client}>
                    <SafeAreaProvider initialMetrics={{ frame: { x: 0, y: 0, width: 390, height: 800 }, insets: { top: 0, left: 0, right: 0, bottom: 0 } }}>
                        <ThemeProvider><GpuMemory /></ThemeProvider>
                    </SafeAreaProvider>
                </GaiaClientProvider>
            </QueryClientProvider>,
        );
        await fireEvent.press(await screen.findByTestId('gpu-memory-toggle'));
        await fireEvent.press(await screen.findByRole('radio', { name: /^Keep/ }));
        await fireEvent.press(screen.getByTestId('gpu-apply'));
        expect(await screen.findByText(translator('en')('formNeed.pickGpu'))).toBeTruthy();
        expect(apply).not.toHaveBeenCalled();
        await fireEvent.press(screen.getAllByRole('radio')[1]!);
        await waitFor(() => expect(screen.queryByText(translator('en')('formNeed.pickGpu'))).toBeNull());
        queryClient.clear();
    });

    it('keeps the PC\'s raw exception on a detail line, not inside the sentence', async () => {
        const raw = "HTTPConnectionPool(host='127.0.0.1', port=9): Max retries exceeded.";
        const client = createFakeClient({ gpuMemory: new GaiaApiError(500, raw) });
        const queryClient = new QueryClient({ defaultOptions: { queries: { retry: false } } });
        await render(
            <QueryClientProvider client={queryClient}>
                <GaiaClientProvider client={client}>
                    <SafeAreaProvider initialMetrics={{ frame: { x: 0, y: 0, width: 390, height: 800 }, insets: { top: 0, left: 0, right: 0, bottom: 0 } }}>
                        <ThemeProvider><GpuMemory /></ThemeProvider>
                    </SafeAreaProvider>
                </GaiaClientProvider>
            </QueryClientProvider>,
        );
        expect(await screen.findByText(/^Something went wrong on your PC/)).toBeTruthy();
        expect(screen.getByText(raw)).toBeTruthy();
        queryClient.clear();
    });
});
