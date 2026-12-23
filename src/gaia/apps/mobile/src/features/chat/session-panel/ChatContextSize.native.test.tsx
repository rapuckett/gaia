// Copyright(C) 2026 Advanced Micro Devices, Inc. All rights reserved.
// SPDX-License-Identifier: MIT

import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { fireEvent, render, screen, waitFor } from '@testing-library/react-native';
import type { ReactNode } from 'react';
import { Platform, StyleSheet } from 'react-native';
import { SafeAreaProvider } from 'react-native-safe-area-context';

import type { ContextChoice, ContextFit } from '@/api/client.types';
import { createFakeClient } from '@/api/fake';
import { GaiaClientProvider } from '@/data';
import { UIProvider } from '@/ui';

import { ChatContextSize } from './ChatContextSize';

jest.mock('expo-constants', () => ({ __esModule: true, default: { expoConfig: { version: 'test' } } }));

const describeNative = Platform.OS === 'web' ? describe.skip : describe;
const MODEL = 'Gemma-4-E4B-it-GGUF';
const CHOICE: ContextChoice = {
    model: MODEL, display_name: 'Gemma 4 E4B', chosen: 131072, automatic: 65536, min: 4096, max_fit: 131072,
    options: [8192, 16384, 32768, 65536, 131072], loaded_ctx: 131072, memory_source: 'gpu', note: null,
};
const fit = (available: boolean, blocker: 'off' | 'harness' | null = available ? null : 'off'): ContextFit => ({
    model: MODEL, local: true, window: 131072, turns: 14, history_tokens: 56000, history_budget: 110000, overhead_measured: true,
    summaries: { available, blocker },
});
const COMPACTED = { ctx_size: 65536, history_budget: 55000, turns_folded: 8, tokens_before: 56000, tokens_after: 29000, summary_tokens: 1200, fits: true };

function setup(contextFit: ContextFit, choice: ContextChoice = CHOICE) {
    const client = createFakeClient({ contextFit, contexts: { [MODEL]: choice }, compacted: COMPACTED, settings: { history_compaction: false } as never });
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
    return { client, wrapper };
}

async function open(contextFit: ContextFit, choice?: ContextChoice) {
    const { client, wrapper } = setup(contextFit, choice);
    await render(<ChatContextSize sessionId="s1" live={false} />, { wrapper });
    await screen.findByTestId('ctx-size-select');
    return client;
}

const pickSize = async (size: number) => {
    await fireEvent.press(screen.getByTestId('ctx-size-select'));
    await fireEvent.press(await screen.findByTestId(`ctx-size-select-option-${size}`));
};

// The success tone tints the notice green; info does not.
const isSuccess = () => /rgba\((4, 112, 43|106, 206, 124),/.test(String(StyleSheet.flatten(screen.getByTestId('ctx-size-notice').props.style).backgroundColor));

describeNative('chat context size picker', () => {
    it('shows the current size selected and how much history the chat holds', async () => {
        await open(fit(true));
        expect(screen.getByTestId('ctx-size-select').props.accessibilityLabel).toMatch(/Context size: .*128K/);
        expect(screen.getByText(/history is .*56.*tokens.*110/)).toBeTruthy();
    });

    it('a size that fits switches directly, with no warning', async () => {
        const client = await open(fit(true), { ...CHOICE, chosen: 32768, loaded_ctx: 32768 });
        await pickSize(65536);
        await waitFor(() => expect(client.contextSets).toEqual([{ model: MODEL, ctxSize: 65536 }]));
        expect(screen.queryByTestId('ctx-size-warning')).toBeNull();
    });

    it('a too-small size warns first; Summarize compacts, then saves the size', async () => {
        const client = await open(fit(true));
        await pickSize(65536);
        expect(await screen.findByTestId('ctx-size-warning')).toBeTruthy();
        expect(client.contextSets).toEqual([]);
        await fireEvent.press(screen.getByTestId('ctx-size-summarize'));
        await waitFor(() => expect(client.contextSets).toEqual([{ model: MODEL, ctxSize: 65536 }]));
        expect(client.compactions).toEqual([{ sessionId: 's1', ctxSize: 65536 }]);
        expect(await screen.findByText(/Summarized 8 older turns/)).toBeTruthy();
    });

    it('without summaries it says how many turns hide, and offers turn on, switch anyway and cancel', async () => {
        const client = await open(fit(false));
        await pickSize(32768);
        expect(await screen.findByText(/hides the oldest \d+ turns/)).toBeTruthy();
        expect(screen.getByTestId('ctx-size-turn-on')).toBeTruthy();
        expect(screen.getByTestId('ctx-size-switch-anyway')).toBeTruthy();
        expect(screen.getByTestId('ctx-size-cancel')).toBeTruthy();
        await fireEvent.press(screen.getByTestId('ctx-size-switch-anyway'));
        await waitFor(() => expect(client.contextSets).toEqual([{ model: MODEL, ctxSize: 32768 }]));
        expect(client.compactions).toEqual([]);
    });

    it('a saved size shows as success', async () => {
        const client = await open(fit(true), { ...CHOICE, chosen: 32768, loaded_ctx: 32768 });
        await pickSize(65536);
        await waitFor(() => expect(client.contextSets.length).toBe(1));
        await screen.findByTestId('ctx-size-notice');
        // The fake reports the size loaded already, so the outcome is a saved line, not a reload.
        expect(isSuccess()).toBe(true);
    });

    it('a reload under way shows as info', async () => {
        const client = await open(fit(true), { ...CHOICE, chosen: 32768, loaded_ctx: 32768 });
        const saved = client.setContextChoice.bind(client);
        client.setContextChoice = async (model, ctxSize) => ({ ...(await saved(model, ctxSize)), reload: { started: true, reason: null } });
        await pickSize(65536);
        await screen.findByTestId('ctx-size-notice');
        expect(isSuccess()).toBe(false);
    });
});
