// Copyright(C) 2026 Advanced Micro Devices, Inc. All rights reserved.
// SPDX-License-Identifier: MIT

import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { render, screen } from '@testing-library/react-native';
import { Platform, StyleSheet } from 'react-native';
import { SafeAreaProvider } from 'react-native-safe-area-context';

import { createFakeClient } from '@/api/fake';
import { GaiaClientProvider } from '@/data';
import { ThemeProvider } from '@/ui';
import { SheetHost } from '@/ui/overlays/SheetHost';

import { ModelServerPanel } from './ModelServerPanel';

jest.mock('expo-constants', () => ({ __esModule: true, default: { expoConfig: { version: 'test' } } }));

const describeNative = Platform.OS === 'web' ? describe.skip : describe;

const SERVER = {
    reachable: true,
    owner: 'gaia',
    version: '10.8.1',
    base_url: 'http://127.0.0.1:13305',
    chat_model: { name: 'Gemma-4-E4B-it-GGUF', backend: 'vulkan', device: 'gpu', recipe: 'llamacpp', ctx_size: 65536, model_type: 'llm' },
    embedding_model: null,
    loaded_models: [],
    available_backends: [{ name: 'vulkan', state: 'installed' }],
    preferred_backend: 'vulkan',
    default_backend: 'vulkan',
} as never;

describeNative('Model server panel rows', () => {
    it('lays each label and value out in a wrapping row, the value at the end of the line', async () => {
        await render(
            <QueryClientProvider client={new QueryClient({ defaultOptions: { queries: { retry: false } } })}>
                <GaiaClientProvider client={createFakeClient({ modelServer: SERVER })}>
                    <SafeAreaProvider initialMetrics={{ frame: { x: 0, y: 0, width: 390, height: 800 }, insets: { top: 0, left: 0, right: 0, bottom: 0 } }}>
                        <ThemeProvider>
                            <SheetHost>
                                <ModelServerPanel />
                            </SheetHost>
                        </ThemeProvider>
                    </SafeAreaProvider>
                </GaiaClientProvider>
            </QueryClientProvider>,
        );
        await screen.findByTestId('advanced-change-model');
        const rows = screen.getAllByTestId('advanced-info-row');
        expect(rows.length).toBeGreaterThanOrEqual(3);
        for (const row of rows) expect(StyleSheet.flatten(row.props.style)?.flexWrap).toBe('wrap');
        for (const value of screen.getAllByTestId('advanced-info-value')) {
            expect(StyleSheet.flatten(value.props.style)).toMatchObject({ flexShrink: 0, maxWidth: '100%', marginStart: 'auto' });
        }
    });
});
