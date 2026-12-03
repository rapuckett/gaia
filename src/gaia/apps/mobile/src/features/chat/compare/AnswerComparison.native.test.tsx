// Copyright(C) 2026 Advanced Micro Devices, Inc. All rights reserved.
// SPDX-License-Identifier: MIT

import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { render, screen } from '@testing-library/react-native';
import { Platform } from 'react-native';
import { SafeAreaProvider } from 'react-native-safe-area-context';

import type { ActiveModel, Message, ProviderModel, RetryResult } from '@/api/client.types';
import { modelMenuKeys } from '@/data';
import { UIProvider } from '@/ui';

import { AnswerComparison } from './AnswerComparison';

const opts = { includeHiddenElements: true };
const CLOUD = 'accounts/fireworks/models/qwen3p6';
const LOCAL = 'Gemma-4-E4B-it-GGUF';
const message = { id: 1, session_id: 's', role: 'assistant', content: 'Original answer', created_at: '2026-11-13T14:01:09Z', rag_sources: null } as Message;
const result = { message_id: 1, model: LOCAL, content: 'Retried answer', stats: { model: LOCAL, retried: true, seconds: 2, load_seconds: 0, input_tokens: 1, output_tokens: 1, tokens_per_second: 10, time_to_first_token: 0.1 } } as RetryResult;
const listed = (id: string, display_name: string) => ({ id, display_name }) as ProviderModel;

async function renderComparison(seed: (q: QueryClient) => void) {
    const queryClient = new QueryClient({ defaultOptions: { queries: { retry: false, gcTime: Infinity } } });
    seed(queryClient);
    await render(
        <SafeAreaProvider initialMetrics={{ frame: { x: 0, y: 0, width: 390, height: 800 }, insets: { top: 0, left: 0, right: 0, bottom: 0 } }}>
            <UIProvider>
                <QueryClientProvider client={queryClient}>
                    <AnswerComparison
                        original={message}
                        originalModel={CLOUD}
                        comparison={{ messageId: 1, state: { status: 'ready', result }, keeping: null }}
                        onKeep={() => undefined}
                        onClose={() => undefined}
                    />
                </QueryClientProvider>
            </UIProvider>
        </SafeAreaProvider>,
    );
    return queryClient;
}

(Platform.OS === 'web' ? describe.skip : describe)('Compare answers model names', () => {
    it('names models from the active model and the local list, as the PC does', async () => {
        const q = await renderComparison((c) => {
            c.setQueryData(modelMenuKeys.active, { provider: 'fireworks', model: CLOUD, display_name: 'Qwen3.6 35B A3B (Multimodal)' } as ActiveModel);
            c.setQueryData(modelMenuKeys.models('local'), { provider: 'local', models: [listed(LOCAL, 'Gemma 4 E4B (Multimodal)')] });
        });
        expect(await screen.findByText('Qwen3.6 35B A3B (Multimodal)', opts)).toBeTruthy();
        expect(screen.getByText('Gemma 4 E4B (Multimodal)', opts)).toBeTruthy();
        q.clear();
    });

    it('falls back to the short id for a model in no list', async () => {
        const q = await renderComparison(() => undefined);
        expect(await screen.findByText('qwen3p6', opts)).toBeTruthy();
        expect(screen.getByText(LOCAL, opts)).toBeTruthy();
        q.clear();
    });
});
