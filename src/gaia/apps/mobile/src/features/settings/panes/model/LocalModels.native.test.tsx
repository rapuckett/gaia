// Copyright(C) 2026 Advanced Micro Devices, Inc. All rights reserved.
// SPDX-License-Identifier: MIT

import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { fireEvent, render, screen, waitFor } from '@testing-library/react-native';
import type { ReactNode } from 'react';
import { Platform } from 'react-native';
import { SafeAreaProvider } from 'react-native-safe-area-context';

import type { SetupCatalogEntry, SetupPlan } from '@webui/types';

import type { ActiveModel } from '@/api/client.types';
import { GaiaApiError } from '@/api/errors';
import { createFakeClient, type FakeClientData } from '@/api/fake';
import { GaiaClientProvider } from '@/data';
import { ThemeProvider } from '@/ui';
import { SheetHost } from '@/ui/overlays/SheetHost';

import { LocalModels } from './LocalModels';

jest.mock('expo-constants', () => ({ __esModule: true, default: { expoConfig: { version: 'test' } } }));

// The web project's renderer can't mount react-native-web's DOM or the sheet host.
const describeNative = Platform.OS === 'web' ? describe.skip : describe;

const entry = (e: Partial<SetupCatalogEntry>): SetupCatalogEntry => ({
    id: 'm', name: 'M', roles: ['chat'], purpose: '', if_skipped: null, recipe: null, size_gb: 10, full_size_gb: 10,
    partial: false, partial_gb: 0, downloaded: true, in_lemonade: true, recommended: false, planned: true,
    gaia_model: true, selected: true, skipped: false, chat_choice: true, support: 'verified', reads_images: false,
    reads_mail: true, creates_images: true, source: null, fits: true, need_gb: 12, capacity_gb: 64, fit_reason: null, setup_offer: true, ...e,
});

const plan: SetupPlan = {
    lemonade: { mode: 'gaia', url: null, reachable: true },
    chat_model: { id: 'chat', user_set: false, size_gb: 10, downloaded: true },
    recommended_model: 'chat', decided_after_server: false, memory_gb: 64, memory_source: null, options: [], models: [],
    download_gb: 0, disk: { path: '/', free_gb: 100, reserve_gb: 0, source: 'local' },
    catalog: [entry({ id: 'chat', name: 'Chat-GGUF' }), entry({ id: 'embed', name: 'Embed-GGUF', roles: ['embedding'], chat_choice: false, size_gb: 2, full_size_gb: 2 })],
};

describeNative('Local models', () => {
    it('Remove asks first, Keep deletes nothing, and Remove then calls the PC once', async () => {
        const client = createFakeClient({ setupPlan: plan, setupStatus: { state: 'idle' } });
        const queryClient = new QueryClient({ defaultOptions: { queries: { retry: false } } });
        const wrap = ({ children }: { children: ReactNode }) => (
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
        await render(<LocalModels />, { wrapper: wrap });

        await fireEvent.press(screen.getByTestId('local-models-toggle'));
        expect(screen.queryByTestId('local-remove-chat')).toBeNull();
        await fireEvent.press(await screen.findByTestId('local-remove-embed'));
        await screen.findByText('Remove Embed-GGUF?');
        expect(client.removals).toEqual([]);

        await fireEvent.press(screen.getByTestId('confirm-cancel'));
        expect(client.removals).toEqual([]);

        // The cancelled sheet is still sliding out, so the row reads as hidden for a moment.
        await fireEvent.press(await screen.findByTestId('local-remove-embed', { includeHiddenElements: true }));
        await fireEvent.press(await screen.findByTestId('confirm-ok'));
        await waitFor(() => expect(client.removals).toEqual(['embed']));
        queryClient.clear();
    });
    describe('Apply with a new default chat model', () => {
        const twoChats: SetupPlan = { ...plan, catalog: [...plan.catalog!, entry({ id: 'chat2', name: 'Second-GGUF' })] };
        const active: ActiveModel = { provider: 'local', model: 'chat', display_name: 'Chat', label: null, remote: false, is_default: true, downloaded: true };
        const apply = async (extra: FakeClientData) => {
            const client = createFakeClient({ setupPlan: twoChats, setupStatus: { state: 'idle' }, activeModel: active, ...extra });
            // The PC answers with the plan holding the new default.
            const choose = client.chooseSetupChatModel.bind(client);
            client.chooseSetupChatModel = async (modelId, ack) => {
                await choose(modelId, ack);
                return { ...twoChats, chat_model: { ...twoChats.chat_model, id: modelId! } };
            };
            const queryClient = new QueryClient({ defaultOptions: { queries: { retry: false } } });
            const wrap = ({ children }: { children: ReactNode }) => (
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
            await render(<LocalModels />, { wrapper: wrap });
            await fireEvent.press(screen.getByTestId('local-models-toggle'));
            await fireEvent.press(await screen.findByTestId('default-chat-model'));
            await fireEvent.press((await screen.findAllByText('Second-GGUF')).at(-1)!);
            await fireEvent.press(await screen.findByTestId('local-apply'));
            return { client, queryClient };
        };

        it('saves the default, then switches the loaded model to it', async () => {
            const { client, queryClient } = await apply({});
            await screen.findByTestId('local-notice-ok');
            expect(client.setupChoices.map((c) => c.modelId)).toContain('chat2');
            expect(client.selected).toEqual(['chat2']);
            queryClient.clear();
        });

        it('keeps the saved default and warns when the switch fails', async () => {
            const { client, queryClient } = await apply({ selectError: new GaiaApiError(500, 'Not enough memory to load it') });
            expect(await screen.findByTestId('local-notice-not-switched')).toBeTruthy();
            expect(screen.getByText(/Saved as the default, but GAIA couldn.t switch to it now: .*Not enough memory/)).toBeTruthy();
            expect(client.setupChoices.map((c) => c.modelId)).toContain('chat2');
            queryClient.clear();
        });
    });
});
