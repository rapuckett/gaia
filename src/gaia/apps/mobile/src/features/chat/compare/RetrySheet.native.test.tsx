// Copyright(C) 2026 Advanced Micro Devices, Inc. All rights reserved.
// SPDX-License-Identifier: MIT

import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { fireEvent, render, screen } from '@testing-library/react-native';
import { Platform } from 'react-native';
import { SafeAreaProvider } from 'react-native-safe-area-context';

import type { ActiveModel, ProviderModel } from '@/api/client.types';
import { createFakeClient } from '@/api/fake';
import { GaiaClientProvider } from '@/data';
import { translator } from '@/i18n/useT';
import { UIProvider } from '@/ui';

import { RetrySheet } from './RetrySheet';

const t = translator('en');
const opts = { includeHiddenElements: true };
const model = (id: string, extra: Partial<ProviderModel> = {}) =>
    ({ id, display_name: id, context_length: 65536, downloaded: true, labels: [], rank: null, note: null, evidence: null, state: 'downloaded', size_gb: null, available: true, ...extra }) as ProviderModel;
const provider = (id: string, name: string, remote: boolean) => ({ id, name, remote, configured: true, blocked: false, privacy_notice: '' });

(Platform.OS === 'web' ? describe.skip : describe)('Retry with', () => {
    it('groups every connected cloud provider, ranked models first, the rest behind Show all', async () => {
        const client = createFakeClient({
            activeModel: { provider: 'fireworks', provider_name: 'Fireworks AI', model: 'fw.a', display_name: 'A', label: null, remote: true, is_default: true, downloaded: true } as ActiveModel,
            providers: { providers: [provider('local', 'Local', false), provider('fireworks', 'Fireworks AI', true), provider('amd', 'AMD LLM Gateway', true)] },
            providerModels: {
                local: { provider: 'local', models: [model('Gemma-4-E4B-it-GGUF')] },
                fireworks: { provider: 'fireworks', models: [model('fw.a', { rank: 1 }), model('fw.b', { rank: 2 }), model('fw.unranked')] },
                amd: { provider: 'amd', models: [model('amd.x', { rank: 1 })] },
            },
        });
        await render(
            <SafeAreaProvider initialMetrics={{ frame: { x: 0, y: 0, width: 390, height: 800 }, insets: { top: 0, left: 0, right: 0, bottom: 0 } }}>
                <UIProvider>
                    <QueryClientProvider client={new QueryClient({ defaultOptions: { queries: { retry: false } } })}>
                        <GaiaClientProvider client={client}>
                            <RetrySheet open onClose={() => undefined} answeredBy="fw.a" onPick={() => undefined} />
                        </GaiaClientProvider>
                    </QueryClientProvider>
                </UIProvider>
            </SafeAreaProvider>,
        );
        expect(await screen.findByText(t('retry.onProvider', { provider: 'Fireworks AI' }), opts)).toBeTruthy();
        expect(screen.getByText('AMD LLM Gateway', opts)).toBeTruthy();
        expect(screen.getByTestId('retry-group-fireworks', opts)).toBeTruthy();
        expect(screen.getByTestId('retry-group-amd', opts)).toBeTruthy();
        expect(screen.getByTestId('retry-group-local', opts)).toBeTruthy();
        expect(screen.getByTestId('retry-model-fireworks-fw.b', opts)).toBeTruthy();
        expect(screen.getByTestId('retry-model-amd-amd.x', opts)).toBeTruthy();
        expect(screen.getByTestId('retry-model-local-Gemma-4-E4B-it-GGUF', opts)).toBeTruthy();
        expect(screen.getByText(/fw\.b/, opts)).toBeTruthy();
        expect(screen.getByText(/amd\.x/, opts)).toBeTruthy();
        expect(screen.queryByText(/fw\.a/, opts)).toBeNull();
        expect(screen.queryByText(/fw\.unranked/, opts)).toBeNull();
        await fireEvent.press(screen.getByTestId('retry-show-all-fireworks', opts));
        expect(screen.getByText(/fw\.unranked/, opts)).toBeTruthy();
    });
});
