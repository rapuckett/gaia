// Copyright(C) 2026 Advanced Micro Devices, Inc. All rights reserved.
// SPDX-License-Identifier: MIT

import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { fireEvent, render, screen, waitFor } from '@testing-library/react-native';
import type { ReactNode } from 'react';
import { Platform, StyleSheet } from 'react-native';
import { SafeAreaProvider } from 'react-native-safe-area-context';

import { createFakeClient } from '@/api/fake';
import { GaiaClientProvider } from '@/data';
import { ThemeProvider } from '@/ui';
import { SheetHost } from '@/ui/overlays/SheetHost';
import { SETUP_SCENES, COMMON } from '../devScenes';
import { initialSelection } from '@webui/components/setup/selection';
import { usePlanSelection } from './planSelection';

import type { SetupStepContext } from '../SetupScreen';
import { ModelsScreen } from './ModelsScreen';

const describeNative = Platform.OS === 'web' ? describe.skip : describe;

describeNative('ModelsScreen', () => {
    it("keeps the PC's reason off the model-list sentence and shows it left to right below", async () => {
        const client = createFakeClient({});
        const queryClient = new QueryClient({ defaultOptions: { queries: { retry: false } } });
        const wrap = ({ children }: { children: ReactNode }) => (
            <QueryClientProvider client={queryClient}>
                <GaiaClientProvider client={client}>
                    <SafeAreaProvider initialMetrics={{ frame: { x: 0, y: 0, width: 390, height: 800 }, insets: { top: 0, left: 0, right: 0, bottom: 0 } }}>
                        <ThemeProvider>{children}</ThemeProvider>
                    </SafeAreaProvider>
                </GaiaClientProvider>
            </QueryClientProvider>
        );
        await render(<ModelsScreen ctx={{ locked: false } as unknown as SetupStepContext} close={() => undefined} />, { wrapper: wrap });
        const sentence = await screen.findByText('Couldn’t read the model list from the model server.');
        expect(sentence.props.children).not.toContain('no setup plan');
        expect(StyleSheet.flatten(screen.getByText(/no setup plan/).props.style)).toMatchObject({ writingDirection: 'ltr' });
    });

    describe('Experimental backends switch', () => {
        const mountPlan = async (reachable: boolean, experimental: boolean) => {
            const base = SETUP_SCENES['models/default']!.data.setupPlan ?? COMMON.setupPlan!;
            const setupPlan = { ...base, experimental_backends: experimental, lemonade: { ...base.lemonade, reachable } };
            usePlanSelection.getState().setSelection(initialSelection(setupPlan));
            const client = createFakeClient({ ...COMMON, setupPlan });
            const planReads = jest.spyOn(client, 'getSetupPlan');
            const queryClient = new QueryClient({ defaultOptions: { queries: { retry: false, gcTime: 0 } } });
            await render(
                <QueryClientProvider client={queryClient}>
                    <GaiaClientProvider client={client}>
                        <SafeAreaProvider initialMetrics={{ frame: { x: 0, y: 0, width: 390, height: 800 }, insets: { top: 0, left: 0, right: 0, bottom: 0 } }}>
                            <ThemeProvider>
                                <SheetHost>
                                    <ModelsScreen ctx={{ locked: false, plan: setupPlan } as unknown as SetupStepContext} close={() => undefined} />
                                </SheetHost>
                            </ThemeProvider>
                        </SafeAreaProvider>
                    </GaiaClientProvider>
                </QueryClientProvider>,
            );
            return { client, planReads };
        };

        it('is hidden while the model server is unreachable', async () => {
            await mountPlan(false, false);
            await screen.findByText('Choose your agent and models');
            expect(screen.queryByTestId('advanced-experimental')).toBeNull();
        });

        it("reflects the plan's setting when the server is reachable", async () => {
            await mountPlan(true, true);
            const sw = await screen.findByTestId('advanced-experimental');
            expect(sw.props.accessibilityState?.checked).toBe(true);
        });

        it('asks first, saves on confirm, then re-reads the plan', async () => {
            const { client, planReads } = await mountPlan(true, false);
            await fireEvent.press(await screen.findByTestId('advanced-experimental'));
            expect(client.experimentalSets).toEqual([]);
            const before = planReads.mock.calls.length;
            await fireEvent.press(await screen.findByTestId('advanced-experimental-confirm'));
            await waitFor(() => expect(client.experimentalSets).toEqual([true]));
            await waitFor(() => expect(planReads.mock.calls.length).toBeGreaterThan(before));
        });
    });
});
