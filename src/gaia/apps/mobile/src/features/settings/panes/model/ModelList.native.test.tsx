// Copyright(C) 2026 Advanced Micro Devices, Inc. All rights reserved.
// SPDX-License-Identifier: MIT

import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { fireEvent, render, screen, waitFor, within } from '@testing-library/react-native';
import { useState, type ReactNode } from 'react';
import { Platform, StyleSheet } from 'react-native';
import { SafeAreaProvider } from 'react-native-safe-area-context';

import type { ProviderModel } from '@/api/client.types';
import { GaiaApiError } from '@/api/errors';
import { createFakeClient } from '@/api/fake';
import { GaiaClientProvider } from '@/data';
import { ThemeProvider } from '@/ui';
import { SheetHost } from '@/ui/overlays/SheetHost';
import { translator } from '@/i18n/useT';

import { ModelList } from './ModelList';
import { SeedOpenDetails } from './ModelRow';

// The web project's renderer can't mount react-native-web's DOM or the sheet host.
const describeNative = Platform.OS === 'web' ? describe.skip : describe;
// The confirm sheet animates in; under a full parallel run it can take past findBy's 1 s default.
const SHEET_WAIT = { timeout: 5000 };

const model = (id: string, extra: Partial<ProviderModel>): ProviderModel => ({
    id,
    display_name: id,
    context_length: null,
    downloaded: false,
    labels: [],
    rank: null,
    note: null,
    evidence: null,
    available: true,
    ...extra,
});

describeNative('Model list', () => {
    it('groups by the server flags, and a 403 on Download shows the PC-only notice and leaves the row as it was', async () => {
        const client = createFakeClient({
            modelDownloadError: new GaiaApiError(403, 'Do this on the PC running GAIA.'),
        });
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
        const models = [
            model('Have-GGUF', { downloaded: true }),
            model('Want-GGUF', {}),
            model('Never-GGUF', { available: false, unavailable_reason: 'needs 64 GB' }),
        ];
        await render(
            <ModelList provider="local" remote={false} models={models} activeModel="Have-GGUF" switching={null} asked={null} onAsk={jest.fn()} onUse={jest.fn()} onRefresh={jest.fn()} />,
            { wrapper: wrap },
        );

        expect(screen.getByTestId('model-group-downloaded')).toHaveTextContent(/Have-GGUF/);
        expect(screen.getByTestId('model-group-available')).toBeTruthy();
        expect(screen.queryByTestId('model-download-Want-GGUF')).toBeNull();
        await fireEvent.press(screen.getByLabelText('Available to download'));
        expect(screen.getByTestId('model-group-unavailable')).toBeTruthy();
        expect(screen.queryByTestId('model-download-Never-GGUF')).toBeNull();

        await fireEvent.press(await screen.findByTestId('model-download-Want-GGUF'));
        await screen.findByText('Change this on the PC running GAIA.');
        expect(screen.getByTestId('model-download-Want-GGUF')).toBeTruthy();
        expect(client.modelDownloads).toEqual([]);
        queryClient.clear();
    });
    it('shows a custom model\'s source URL on its own left-to-right line, outside the translated sentence', async () => {
        const url = 'https://huggingface.co/me/my-tuned-GGUF';
        const client = createFakeClient({});
        const queryClient = new QueryClient({ defaultOptions: { queries: { retry: false } } });
        const wrap = ({ children }: { children: ReactNode }) => (
            <QueryClientProvider client={queryClient}>
                <GaiaClientProvider client={client}>
                    <SafeAreaProvider initialMetrics={{ frame: { x: 0, y: 0, width: 390, height: 800 }, insets: { top: 0, left: 0, right: 0, bottom: 0 } }}>
                        <ThemeProvider>
                            <SeedOpenDetails.Provider value="user.my-tuned-GGUF">
                                <SheetHost>{children}</SheetHost>
                            </SeedOpenDetails.Provider>
                        </ThemeProvider>
                    </SafeAreaProvider>
                </GaiaClientProvider>
            </QueryClientProvider>
        );
        const mine = model('user.my-tuned-GGUF', { downloaded: true, custom: true, source_url: url });
        await render(
            <ModelList provider="local" remote={false} models={[mine]} activeModel="" switching={null} asked={null} onAsk={jest.fn()} onUse={jest.fn()} onRefresh={jest.fn()} />,
            { wrapper: wrap },
        );

        const line = screen.getByText(url);
        expect(StyleSheet.flatten(line.props.style).writingDirection).toBe('ltr');
        expect(screen.getByText('From').props.children).not.toContain(url);
        queryClient.clear();
    });

    it("keeps the PC's reason a model can't run off the sentence, on its own left-to-right line", async () => {
        const client = createFakeClient({});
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
        const models = [model('Have-GGUF', { downloaded: true }), model('Never-GGUF', { available: false, unavailable_reason: 'needs 64 GB' })];
        await render(
            <ModelList provider="local" remote={false} models={models} activeModel="Have-GGUF" switching={null} asked={null} onAsk={jest.fn()} onUse={jest.fn()} onRefresh={jest.fn()} />,
            { wrapper: wrap },
        );
        await fireEvent.press(screen.getByLabelText(translator('en')('mobileApp.settings.model.groupUnavailable')));
        expect((await screen.findByText("Can't run here")).props.children).not.toContain('64 GB');
        expect(StyleSheet.flatten(screen.getByText('needs 64 GB').props.style)).toMatchObject({ writingDirection: 'ltr' });
        queryClient.clear();
    });

    describe('Use on a tight model', () => {
        const mountList = async (onUse: jest.Mock) => {
            const queryClient = new QueryClient({ defaultOptions: { queries: { retry: false } } });
            const wrap = ({ children }: { children: ReactNode }) => (
                <QueryClientProvider client={queryClient}>
                    <GaiaClientProvider client={createFakeClient()}>
                        <SafeAreaProvider initialMetrics={{ frame: { x: 0, y: 0, width: 390, height: 800 }, insets: { top: 0, left: 0, right: 0, bottom: 0 } }}>
                            <ThemeProvider>
                                <SheetHost>{children}</SheetHost>
                            </ThemeProvider>
                        </SafeAreaProvider>
                    </GaiaClientProvider>
                </QueryClientProvider>
            );
            const models = [
                model('Have-GGUF', { downloaded: true }),
                model('Big-GGUF', { downloaded: true, fits: true, tight: true }),
                model('Small-GGUF', { downloaded: true, fits: true }),
            ];
            await render(
                <ModelList provider="local" remote={false} models={models} activeModel="Have-GGUF" switching={null} asked={null} onAsk={jest.fn()} onUse={onUse} onRefresh={jest.fn()} />,
                { wrapper: wrap },
            );
        };

        it('asks first: nothing switches until Use it anyway', async () => {
            const onUse = jest.fn();
            await mountList(onUse);
            await fireEvent.press(await screen.findByTestId('model-use-Big-GGUF'));
            expect(await screen.findByText('Use it anyway', {}, SHEET_WAIT)).toBeTruthy();
            expect(onUse).not.toHaveBeenCalled();
            await fireEvent.press(screen.getByTestId('confirm-ok'));
            await waitFor(() => expect(onUse).toHaveBeenCalledWith('Big-GGUF'));
        });

        it('Cancel calls nothing', async () => {
            const onUse = jest.fn();
            await mountList(onUse);
            await fireEvent.press(await screen.findByTestId('model-use-Big-GGUF'));
            const cancel = await screen.findByTestId('confirm-cancel', {}, SHEET_WAIT);
            expect(cancel).toHaveTextContent('Cancel');
            await fireEvent.press(cancel);
            // The sheet's exit timer can run before the next line; the assertions must hold either way.
            await new Promise((r) => setTimeout(r, 5));
            await waitFor(() => expect(screen.queryByTestId('confirm-cancel')).toBeNull(), SHEET_WAIT);
            expect(onUse).not.toHaveBeenCalled();
        });

        it('a model that is not tight switches at once', async () => {
            const onUse = jest.fn();
            await mountList(onUse);
            await fireEvent.press(await screen.findByTestId('model-use-Small-GGUF'));
            expect(onUse).toHaveBeenCalledWith('Small-GGUF');
            expect(screen.queryByTestId('confirm-ok')).toBeNull();
        });
    });

    describe('Use on a model the provider no longer serves', () => {
        function Held({ onUse }: { onUse: (id: string) => void }) {
            const [asked, setAsked] = useState<string | null>(null);
            const models = [model('old', { provider_missing: true }), model('fine', {})];
            return <ModelList provider="fireworks" providerLabel="Fireworks AI" remote models={models.map((m) => ({ ...m, downloaded: true }))} activeModel="other" switching={null} asked={asked} onAsk={setAsked} onUse={onUse} onRefresh={jest.fn()} />;
        }
        const mountHeld = async (onUse: jest.Mock) => {
            const queryClient = new QueryClient({ defaultOptions: { queries: { retry: false } } });
            await render(
                <QueryClientProvider client={queryClient}>
                    <GaiaClientProvider client={createFakeClient()}>
                        <SafeAreaProvider initialMetrics={{ frame: { x: 0, y: 0, width: 390, height: 800 }, insets: { top: 0, left: 0, right: 0, bottom: 0 } }}>
                            <ThemeProvider>
                                <SheetHost>
                                    <Held onUse={onUse} />
                                </SheetHost>
                            </ThemeProvider>
                        </SafeAreaProvider>
                    </GaiaClientProvider>
                </QueryClientProvider>,
            );
        };

        it('says so first and switches only on the button under the message', async () => {
            const onUse = jest.fn();
            await mountHeld(onUse);
            await fireEvent.press(await screen.findByTestId('model-use-old'));
            expect(screen.getByText(/doesn't offer/)).toBeTruthy();
            expect(onUse).not.toHaveBeenCalled();
            await fireEvent.press(within(screen.getByTestId('model-gone-old')).getByRole('button'));
            expect(onUse).toHaveBeenCalledWith('old');
        });

        it('takes the message away when another model is chosen', async () => {
            const onUse = jest.fn();
            await mountHeld(onUse);
            await fireEvent.press(await screen.findByTestId('model-use-old'));
            await fireEvent.press(screen.getByTestId('model-use-fine'));
            await waitFor(() => expect(screen.queryByText(/doesn't offer/)).toBeNull());
            expect(onUse.mock.calls).toEqual([['fine']]);
        });
    });
});
