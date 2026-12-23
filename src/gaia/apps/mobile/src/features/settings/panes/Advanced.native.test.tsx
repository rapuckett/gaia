// Copyright(C) 2026 Advanced Micro Devices, Inc. All rights reserved.
// SPDX-License-Identifier: MIT

import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { fireEvent, render, screen, within } from '@testing-library/react-native';
import type { ReactNode } from 'react';
import { Platform, StyleSheet } from 'react-native';
import { SafeAreaProvider } from 'react-native-safe-area-context';

import { GaiaApiError } from '@/api/errors';
import type { SystemStatus } from '@/api/client.types';
import { createFakeClient } from '@/api/fake';
import { GaiaClientProvider } from '@/data';
import { ThemeProvider } from '@/ui';
import { fontFamily } from '@/ui/theme/fonts';
import { SheetHost } from '@/ui/overlays/SheetHost';

import Advanced from './Advanced';

// Some Expo modules read Expo's config, which needs APP_ENV; jest doesn't set it.
jest.mock('expo-constants', () => ({ __esModule: true, default: { expoConfig: { version: 'test' } } }));

// The Logs card has its own tests, and reading Expo's config needs APP_ENV, which jest doesn't set.
jest.mock('@/features/logs', () => ({ LogsCard: () => null }));

// The web project's renderer can't mount react-native-web's DOM or the sheet host.
const describeNative = Platform.OS === 'web' ? describe.skip : describe;

const WRONG_MODEL = {
    lemonade_running: true,
    lemonade_version: '10.8',
    model_loaded: 'Other-Model',
    expected_model_loaded: false,
    context_size_sufficient: true,
    model_downloaded: true,
    default_model_name: 'Gemma-4-E4B-it-GGUF',
    disk_space_gb: 120,
    memory_available_gb: 40,
    embedding_model_loaded: true,
    download_progress: null,
} as unknown as SystemStatus;

describeNative('Advanced pane', () => {
    it('a 403 on Load model shows the PC-only notice and leaves the model row as it was', async () => {
        const client = createFakeClient({ status: WRONG_MODEL, modelActionError: new GaiaApiError(403, 'Do this on the PC running GAIA.') });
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
        await render(<Advanced />, { wrapper: wrap });
        await screen.findByText('Wrong model loaded.');

        fireEvent.press(screen.getByTestId('advanced-load'));

        await screen.findByText('Change this on the PC running GAIA.');
        expect(screen.getByText('Wrong model loaded.')).toBeTruthy();
        expect(screen.getByText(/Other-Model/)).toBeTruthy();
        for (let node: { props: { numberOfLines?: number }; parent: unknown } | null = screen.getByText(/Other-Model/); node; node = node.parent as typeof node) {
            expect(node.props.numberOfLines).toBeUndefined();
        }
        expect(screen.getByText('Load model')).toBeTruthy();
        expect(client.modelLoads).toEqual([]);
        queryClient.clear();
    });

    it('names the loaded local model by its display name, not its id', async () => {
        const status = { ...WRONG_MODEL, model_loaded: 'Gemma-4-E4B-it-GGUF', expected_model_loaded: true } as SystemStatus;
        const client = createFakeClient({
            status,
            providerModels: { local: { provider: 'local', models: [{ id: 'Gemma-4-E4B-it-GGUF', display_name: 'Gemma 4 E4B' }] } } as never,
        });
        const queryClient = new QueryClient({ defaultOptions: { queries: { retry: false } } });
        await render(
            <QueryClientProvider client={queryClient}>
                <GaiaClientProvider client={client}>
                    <SafeAreaProvider initialMetrics={{ frame: { x: 0, y: 0, width: 390, height: 800 }, insets: { top: 0, left: 0, right: 0, bottom: 0 } }}>
                        <ThemeProvider>
                            <SheetHost>
                                <Advanced />
                            </SheetHost>
                        </ThemeProvider>
                    </SafeAreaProvider>
                </GaiaClientProvider>
            </QueryClientProvider>,
        );
        await screen.findByText(/Gemma 4 E4B/);
        expect(screen.queryByText(/Gemma-4-E4B-it-GGUF/)).toBeNull();
        queryClient.clear();
    });

    it('lets a value wrap onto its own line, by layout and not by length', async () => {
        const mountWith = async (status: SystemStatus) => {
            const client = createFakeClient({ status });
            const queryClient = new QueryClient({ defaultOptions: { queries: { retry: false } } });
            await render(
                <QueryClientProvider client={queryClient}>
                    <GaiaClientProvider client={client}>
                        <SafeAreaProvider initialMetrics={{ frame: { x: 0, y: 0, width: 390, height: 800 }, insets: { top: 0, left: 0, right: 0, bottom: 0 } }}>
                            <ThemeProvider>
                                <SheetHost>
                                    <Advanced />
                                </SheetHost>
                            </ThemeProvider>
                        </SafeAreaProvider>
                    </GaiaClientProvider>
                </QueryClientProvider>,
            );
        };
        await mountWith({ ...WRONG_MODEL, model_loaded: 'Gemma-4-E4B-it-GGUF', expected_model_loaded: true } as SystemStatus);
        const row = (await screen.findAllByTestId('advanced-status-row'))[1]!;
        expect(StyleSheet.flatten(row.props.style)?.flexWrap).toBe('wrap');
        const value = StyleSheet.flatten(screen.getAllByTestId('advanced-status-value')[1]!.props.style);
        expect(value).toMatchObject({ flexShrink: 0, maxWidth: '100%', marginStart: 'auto' });
    });

    it('shows status values in the app font with tabular digits, not a code font', async () => {
        const client = createFakeClient({ status: { ...WRONG_MODEL, model_loaded: 'Gemma-4-E4B-it-GGUF', expected_model_loaded: true } as SystemStatus });
        const queryClient = new QueryClient({ defaultOptions: { queries: { retry: false } } });
        await render(
            <QueryClientProvider client={queryClient}>
                <GaiaClientProvider client={client}>
                    <SafeAreaProvider initialMetrics={{ frame: { x: 0, y: 0, width: 390, height: 800 }, insets: { top: 0, left: 0, right: 0, bottom: 0 } }}>
                        <ThemeProvider>
                            <SheetHost>
                                <Advanced />
                            </SheetHost>
                        </ThemeProvider>
                    </SafeAreaProvider>
                </GaiaClientProvider>
            </QueryClientProvider>,
        );
        const values = await screen.findAllByTestId('advanced-status-value');
        expect(values.length).toBeGreaterThan(0);
        const [first] = within(values[0]!).getAllByText(/./);
        expect(StyleSheet.flatten(first!.props.style).fontVariant).toEqual(['tabular-nums']);
        for (const value of values) {
            const styles = within(value).getAllByText(/./).map((node) => StyleSheet.flatten(node.props.style));
            expect(styles.every((style) => style?.fontFamily !== fontFamily({ weight: 'semibold', mono: true, display: false }))).toBe(true);
        }
    });

    it('says why the model server could not be queried when the PC reports an error', async () => {
        const status = { ...WRONG_MODEL, lemonade_running: false, lemonade_error: 'Connection refused', lemonade_version: null } as unknown as SystemStatus;
        const client = createFakeClient({ status });
        const queryClient = new QueryClient({ defaultOptions: { queries: { retry: false } } });
        await render(
            <QueryClientProvider client={queryClient}>
                <GaiaClientProvider client={client}>
                    <SafeAreaProvider initialMetrics={{ frame: { x: 0, y: 0, width: 390, height: 800 }, insets: { top: 0, left: 0, right: 0, bottom: 0 } }}>
                        <ThemeProvider>
                            <SheetHost><Advanced /></SheetHost>
                        </ThemeProvider>
                    </SafeAreaProvider>
                </GaiaClientProvider>
            </QueryClientProvider>,
        );
        expect(await screen.findByText(/Could not query it: .*Connection refused/)).toBeTruthy();
        queryClient.clear();
    });

    it.each([
        ['words a stopped server by the PC\'s start_hint_key', { start_instruction: 'Start the Lemonade app.', start_hint_key: 'macos_app' }, /Start the Lemonade app from Applications, then retry\./],
        ['falls back to the Not running hint when there is no instruction', { start_instruction: null }, /Chats wait until it is back/],
    ])('a stopped server %s', async (_name, patch, expected) => {
        const status = { ...WRONG_MODEL, lemonade_running: false, lemonade_version: null, lemonade_error: null, start_command: null, ...patch } as unknown as SystemStatus;
        const client = createFakeClient({ status });
        const queryClient = new QueryClient({ defaultOptions: { queries: { retry: false } } });
        await render(
            <QueryClientProvider client={queryClient}>
                <GaiaClientProvider client={client}>
                    <SafeAreaProvider initialMetrics={{ frame: { x: 0, y: 0, width: 390, height: 800 }, insets: { top: 0, left: 0, right: 0, bottom: 0 } }}>
                        <ThemeProvider>
                            <SheetHost><Advanced /></SheetHost>
                        </ThemeProvider>
                    </SafeAreaProvider>
                </GaiaClientProvider>
            </QueryClientProvider>,
        );
        expect(await screen.findByText(expected)).toBeTruthy();
        queryClient.clear();
    });

    it('lists every GPU the model server reports, with the memory beside the one it sized', async () => {
        const status = { ...WRONG_MODEL, gpu_name: 'Radeon A', gpu_names: ['Radeon A', 'Radeon B'], gpu_vram_gb: 48 } as SystemStatus;
        const client = createFakeClient({ status });
        const queryClient = new QueryClient({ defaultOptions: { queries: { retry: false } } });
        await render(
            <QueryClientProvider client={queryClient}>
                <GaiaClientProvider client={client}>
                    <SafeAreaProvider initialMetrics={{ frame: { x: 0, y: 0, width: 390, height: 800 }, insets: { top: 0, left: 0, right: 0, bottom: 0 } }}>
                        <ThemeProvider>
                            <SheetHost><Advanced /></SheetHost>
                        </ThemeProvider>
                    </SafeAreaProvider>
                </GaiaClientProvider>
            </QueryClientProvider>,
        );
        fireEvent.press(await screen.findByText('More details'));
        expect(await screen.findByText(/Radeon A \(48\.0 GB\)/)).toBeTruthy();
        expect(screen.getByText(/Radeon B/)).toBeTruthy();
        queryClient.clear();
    });
});
