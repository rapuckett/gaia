// Copyright(C) 2026 Advanced Micro Devices, Inc. All rights reserved.
// SPDX-License-Identifier: MIT

import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { render, screen } from '@testing-library/react-native';
import { useEffect, type ReactNode } from 'react';
import { Platform } from 'react-native';
import { SafeAreaProvider } from 'react-native-safe-area-context';

import { PLACE_HUES } from '@webui/components/modelMeta';

import type { ActiveModel } from '@/api/client.types';
import { GaiaApiError } from '@/api/errors';
import { createFakeClient } from '@/api/fake';
import { GaiaClientProvider } from '@/data';
import { hueColor } from '@/ui/lists/ChatIcon';
import { ThemeProvider, useTheme } from '@/ui';
import { SheetHost } from '@/ui/overlays/SheetHost';

import { RunModeChip } from './RunModeChip';
import { RUN_MODES } from './runModes';
import { useRunsOn } from './useRunsOn';

jest.mock('expo-constants', () => ({ __esModule: true, default: { expoConfig: { version: 'test' } } }));

const describeNative = Platform.OS === 'web' ? describe.skip : describe;

const ACTIVE: ActiveModel = { provider: 'local', model: 'Gemma-4-E4B-it-GGUF', display_name: 'Gemma 4 E4B', label: null, remote: false, inference_remote: false, is_default: true, downloaded: true };

describeNative('RunModeChip', () => {
    it('says the queued switch failed, with the PC reason, once the reply ends', async () => {
        const client = createFakeClient({ activeModel: ACTIVE, selectError: new GaiaApiError(500, 'Not enough memory to load it') });
        const queryClient = new QueryClient({ defaultOptions: { queries: { retry: false } } });
        const wrapper = ({ children }: { children: ReactNode }) => (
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
        await render(
            <RunModeChip initialOpen initialQueued={{ model: 'Qwen3.6-35B-A3B-GGUF', name: 'Qwen3.6 35B A3B', mode: 'local' }} />,
            { wrapper },
        );
        expect(await screen.findByText(/Couldn.t switch to .*Qwen3\.6 35B A3B/)).toBeTruthy();
        expect(await screen.findByText(/Not enough memory to load it/)).toBeTruthy();
        queryClient.clear();
    });

    it('names the model and where it runs for a screen reader', async () => {
        const client = createFakeClient({ activeModel: ACTIVE });
        const queryClient = new QueryClient({ defaultOptions: { queries: { retry: false } } });
        const wrapper = ({ children }: { children: ReactNode }) => (
            <QueryClientProvider client={queryClient}>
                <GaiaClientProvider client={client}>
                    <SafeAreaProvider initialMetrics={{ frame: { x: 0, y: 0, width: 390, height: 800 }, insets: { top: 0, left: 0, right: 0, bottom: 0 } }}>
                        <ThemeProvider>{children}</ThemeProvider>
                    </SafeAreaProvider>
                </GaiaClientProvider>
            </QueryClientProvider>
        );
        await render(<RunModeChip />, { wrapper });
        expect(await screen.findByLabelText(/^Model: .*Gemma 4 E4B.*, Local$/)).toBeTruthy();
        queryClient.clear();
    });

    it.each([
        ['several clouds, none named', { remote: true, inference_remote: true, inference_provider: null, inference_provider_name: null }, /Runs on a cloud provider/],
        ['a provider the PC names', { remote: false, inference_remote: true, inference_provider: 'studio', inference_provider_name: 'Studio' }, /Runs on Studio/],
    ])('a hybrid setup reads as Cloud, never as local: %s', async (_case, fields, hint) => {
        const client = createFakeClient({ activeModel: { ...ACTIVE, ...fields } as ActiveModel });
        const queryClient = new QueryClient({ defaultOptions: { queries: { retry: false } } });
        const wrapper = ({ children }: { children: ReactNode }) => (
            <QueryClientProvider client={queryClient}>
                <GaiaClientProvider client={client}>
                    <SafeAreaProvider initialMetrics={{ frame: { x: 0, y: 0, width: 390, height: 800 }, insets: { top: 0, left: 0, right: 0, bottom: 0 } }}>
                        <ThemeProvider>{children}</ThemeProvider>
                    </SafeAreaProvider>
                </GaiaClientProvider>
            </QueryClientProvider>
        );
        await render(<RunModeChip />, { wrapper });
        const chip = await screen.findByLabelText(/^Model: .*, Cloud$/);
        expect(chip.props.accessibilityHint).toMatch(hint);
        queryClient.clear();
    });

    it.each([null, undefined])('names the model and no place when the PC cannot say where it runs (%s)', async (inference_remote) => {
        const client = createFakeClient({ activeModel: { ...ACTIVE, inference_remote } });
        const queryClient = new QueryClient({ defaultOptions: { queries: { retry: false } } });
        let row: ReturnType<typeof useRunsOn>['option'] | undefined;
        function Row() {
            const option = useRunsOn().option;
            useEffect(() => {
                row = option;
            }, [option]);
            return null;
        }
        await render(
            <QueryClientProvider client={queryClient}>
                <GaiaClientProvider client={client}>
                    <SafeAreaProvider initialMetrics={{ frame: { x: 0, y: 0, width: 390, height: 800 }, insets: { top: 0, left: 0, right: 0, bottom: 0 } }}>
                        <ThemeProvider>
                            <RunModeChip />
                            <Row />
                        </ThemeProvider>
                    </SafeAreaProvider>
                </GaiaClientProvider>
            </QueryClientProvider>,
        );
        const chip = await screen.findByLabelText(/^Model: [^,]*Gemma 4 E4B[^,]*$/);
        expect(chip.props.accessibilityHint).toBeUndefined();
        expect(screen.queryByText(/Local|Cloud|Mode|Unknown/)).toBeNull();
        expect(row).toMatchObject({ place: null, model: 'Gemma 4 E4B' });
        queryClient.clear();
    });

    it('gives Local, Gateway and Cloud three different place hues from the theme', async () => {
        let colors!: ReturnType<typeof useTheme>['colors'];
        function Probe() {
            colors = useTheme().colors;
            return null;
        }
        await render(<ThemeProvider><Probe /></ThemeProvider>);
        const hues = RUN_MODES.map((mode) => hueColor(colors, PLACE_HUES[mode]));
        expect(new Set(hues).size).toBe(3);
        for (const hue of hues) expect(hue).toMatch(/^#/);
    });
});
