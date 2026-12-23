// Copyright(C) 2026 Advanced Micro Devices, Inc. All rights reserved.
// SPDX-License-Identifier: MIT

import type { InferenceStats } from '@webui/types';
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { fireEvent, render, screen } from '@testing-library/react-native';
import { SafeAreaProvider } from 'react-native-safe-area-context';

import { createFakeClient } from '@/api/fake';
import type { ProviderModel } from '@/api/client.types';
import { GaiaClientProvider } from '@/data';
import { translator } from '@/i18n/useT';
import { ThemeProvider } from '@/ui';

import { AnswerFooter } from './AnswerFooter';

const t = translator('en');

const FULL = { tokens_per_second: 20, time_to_first_token: 1, input_tokens: 10, output_tokens: 10 };
const LOCAL = [{ id: 'Qwen3.6-35B-A3B-GGUF', display_name: 'Qwen 3.6 35B' } as ProviderModel];
const mount = (stats: Partial<InferenceStats>, shown = true) =>
    render(
        <QueryClientProvider client={new QueryClient({ defaultOptions: { queries: { retry: false } } })}>
            <GaiaClientProvider client={createFakeClient({ providerModels: { local: { provider: 'local', models: LOCAL } } })}>
                <SafeAreaProvider initialMetrics={{ frame: { x: 0, y: 0, width: 390, height: 800 }, insets: { top: 0, left: 0, right: 0, bottom: 0 } }}>
                    <ThemeProvider>
                        <AnswerFooter stats={{ ...FULL, ...stats }} showStats={shown} />
                    </ThemeProvider>
                </SafeAreaProvider>
            </GaiaClientProvider>
        </QueryClientProvider>,
    );

describe('AnswerFooter visibility', () => {
    it('shows no stats line by default', async () => {
        await mount({ seconds: 4 }, false);
        expect(screen.queryByTestId('answer-footer')).toBeNull();
    });

    it('shows the stats line when asked to', async () => {
        await mount({ seconds: 4 }, true);
        expect(screen.getByTestId('answer-footer')).toBeTruthy();
    });

    it('keeps a degraded-route warning visible while the stats are hidden', async () => {
        await mount({ seconds: 4, route: { model: 'x', degraded: true, notice: 'Routing is struggling.' } }, false);
        expect(screen.getByText('Routing is struggling.')).toBeTruthy();
        expect(screen.queryByTestId('answer-footer')).toBeNull();
    });
});

describe('AnswerFooter hybrid route', () => {
    it('names the model the router picked, with its reason one tap away', async () => {
        await mount({ seconds: 4, route: { model: 'Qwen3.6-35B-A3B-GGUF', reason: 'Needs the larger model.' } });
        expect(await screen.findByText(/Qwen 3\.6 35B/)).toBeTruthy();
        expect(screen.queryByText(/Qwen3\.6-35B-A3B-GGUF/)).toBeNull();
        fireEvent.press(screen.getByTestId('answer-footer-toggle'));
        expect(await screen.findByText(t('msg.route', { reason: '' }).trim())).toBeTruthy();
        expect(screen.getByTestId('answer-route-reason').props.children).toBe('Needs the larger model.');
    });

    it('hides the pick on a retried answer but still shows a degraded-route warning', async () => {
        await mount({ seconds: 4, retried: true, route: { model: 'x', degraded: true, notice: 'Routing is struggling.' } });
        expect(screen.queryByTestId('answer-route')).toBeNull();
        expect(screen.getByText('Routing is struggling.')).toBeTruthy();
    });
});
