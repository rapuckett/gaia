// Copyright(C) 2026 Advanced Micro Devices, Inc. All rights reserved.
// SPDX-License-Identifier: MIT

import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { fireEvent, render, screen } from '@testing-library/react-native';
import type { ReactNode } from 'react';
import { Platform, StyleSheet } from 'react-native';
import { SafeAreaProvider } from 'react-native-safe-area-context';

import type { ContextChoice } from '@/api/client.types';
import { createFakeClient } from '@/api/fake';
import { GaiaClientProvider } from '@/data';
import { UIProvider } from '@/ui';

import { ContextSize } from './ContextSize';

jest.mock('../../../chat/session-panel/ChatContextSize', () => ({ RELOAD_POLL_MS: 50, RELOAD_WAIT_MS: 3000 }));
jest.mock('expo-constants', () => ({ __esModule: true, default: { expoConfig: { version: 'test' } } }));

const describeNative = Platform.OS === 'web' ? describe.skip : describe;
const MODEL = 'Gemma-4-E4B-it-GGUF';
const CHOICE: ContextChoice = {
    model: MODEL, display_name: 'Gemma 4 E4B', chosen: 32768, automatic: 65536, min: 4096, max_fit: 131072,
    options: [8192, 16384, 32768, 65536, 131072], loaded_ctx: 32768, memory_source: 'gpu', note: null,
};

// The success tone tints the notice green; info does not.
const isSuccess = () => /rgba\((41, 109, 50|92, 201, 110),/.test(String(StyleSheet.flatten(screen.getByTestId('ctx-size-notice').props.style).backgroundColor));

describeNative('Settings > context size reload', () => {
    it('says so when the reload never reports back at the picked size', async () => {
        const base = createFakeClient({ contexts: { [MODEL]: CHOICE } });
        const client = {
            ...base,
            setContextChoice: async (model: string, ctxSize: number | null) => ({ ...CHOICE, chosen: ctxSize, reload: { started: true, reason: null } }),
        } as typeof base;
        const queryClient = new QueryClient({ defaultOptions: { queries: { retry: false } } });
        const wrapper = ({ children }: { children: ReactNode }) => (
            <QueryClientProvider client={queryClient}>
                <GaiaClientProvider client={client}>
                    <SafeAreaProvider initialMetrics={{ frame: { x: 0, y: 0, width: 390, height: 800 }, insets: { top: 0, left: 0, right: 0, bottom: 0 } }}>
                        <UIProvider>{children}</UIProvider>
                    </SafeAreaProvider>
                </GaiaClientProvider>
            </QueryClientProvider>
        );
        await render(<ContextSize model={MODEL} />, { wrapper });
        await fireEvent.press(await screen.findByTestId('ctx-size-select'));
        await fireEvent.press(await screen.findByTestId('ctx-size-select-option-65536'));
        await screen.findByTestId('ctx-size-notice');
        expect(screen.queryByText(/hasn't reported back/)).toBeNull();
        expect(isSuccess()).toBe(false);

        expect(await screen.findByText(/Gemma 4 E4B hasn't reported back at .*64K/, undefined, { timeout: 10000 })).toBeTruthy();
        expect(isSuccess()).toBe(false);
        queryClient.clear();
    }, 20000);

    it('a saved size that needs no reload shows as success', async () => {
        const base = createFakeClient({ contexts: { [MODEL]: CHOICE } });
        const client = {
            ...base,
            setContextChoice: async (model: string, ctxSize: number | null) => ({ ...CHOICE, chosen: ctxSize, reload: { started: false, reason: 'already_loaded' } }),
        } as typeof base;
        const queryClient = new QueryClient({ defaultOptions: { queries: { retry: false } } });
        const wrapper = ({ children }: { children: ReactNode }) => (
            <QueryClientProvider client={queryClient}>
                <GaiaClientProvider client={client}>
                    <SafeAreaProvider initialMetrics={{ frame: { x: 0, y: 0, width: 390, height: 800 }, insets: { top: 0, left: 0, right: 0, bottom: 0 } }}>
                        <UIProvider>{children}</UIProvider>
                    </SafeAreaProvider>
                </GaiaClientProvider>
            </QueryClientProvider>
        );
        await render(<ContextSize model={MODEL} />, { wrapper });
        await fireEvent.press(await screen.findByTestId('ctx-size-select'));
        await fireEvent.press(await screen.findByTestId('ctx-size-select-option-65536'));
        await screen.findByTestId('ctx-size-notice');
        expect(isSuccess()).toBe(true);
        queryClient.clear();
    });
});
