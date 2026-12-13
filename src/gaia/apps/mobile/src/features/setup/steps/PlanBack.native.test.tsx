// Copyright(C) 2026 Advanced Micro Devices, Inc. All rights reserved.
// SPDX-License-Identifier: MIT

import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { fireEvent, render, screen } from '@testing-library/react-native';
import type { ReactNode } from 'react';
import { Platform } from 'react-native';
import { SafeAreaProvider } from 'react-native-safe-area-context';

import { createFakeClient } from '@/api/fake';
import { GaiaClientProvider } from '@/data';
import { translator } from '@/i18n/useT';
import { ThemeProvider } from '@/ui';
import { SheetHost } from '@/ui/overlays/SheetHost';

import { COMMON } from '../devScenes';
import type { SetupStepContext } from '../SetupScreen';
import { PlanWithScreens } from './PlanScreensHost';
import type { PlanScreenName } from './planScreens';
import { usePlanSelection } from './planSelection';

jest.mock('expo-router', () => ({
    useIsFocused: () => true,
    router: { replace: jest.fn() },
    useRouter: () => ({ push: jest.fn(), replace: jest.fn(), back: jest.fn(), canGoBack: () => false }),
}));

const describeNative = Platform.OS === 'web' ? describe.skip : describe;
const t = translator('en');

let queryClient: QueryClient;

const show = async (leftOn: PlanScreenName | null, locked = false) => {
    const left: { current: PlanScreenName | null } = { current: leftOn };
    const client = createFakeClient(COMMON);
    queryClient = new QueryClient({ defaultOptions: { queries: { retry: false } } });
    const wrap = ({ children }: { children: ReactNode }) => (
        <QueryClientProvider client={queryClient}>
            <GaiaClientProvider client={client}>
                <SafeAreaProvider initialMetrics={{ frame: { x: 0, y: 0, width: 390, height: 800 }, insets: { top: 0, left: 0, right: 0, bottom: 0 } }}>
                    <ThemeProvider><SheetHost>{children}</SheetHost></ThemeProvider>
                </SafeAreaProvider>
            </GaiaClientProvider>
        </QueryClientProvider>
    );
    const ctx = {
        stage: 'plan', locked, plan: COMMON.setupPlan, run: null, goTo: jest.fn(), startedRun: jest.fn(),
        planLeftOn: leftOn,
        leavePlanOn: (s: PlanScreenName | null) => {
            left.current = s;
        },
    } as unknown as SetupStepContext;
    await render(<PlanWithScreens ctx={ctx} />, { wrapper: wrap });
    return left;
};

beforeEach(() => usePlanSelection.getState().setSelection(null));
afterEach(() => queryClient.clear());

describeNative('Your setup after Back from Download (FR-DL-01)', () => {
    it('reopens Customize when the download started there', async () => {
        await show('models');
        expect(await screen.findByText(t('setup.models.title'))).toBeTruthy();
    });

    it('opens Your setup when the user left Customize before starting', async () => {
        const leftOn = await show(null);
        await fireEvent.press(await screen.findByText(t('setup.plan.customize')));
        await screen.findByText(t('setup.models.title'));
        expect(leftOn.current).toBe('models');
        await fireEvent.press(screen.getByText(t('setup.back')));
        expect(screen.queryByText(t('setup.models.title'))).toBeNull();
        expect(leftOn.current).toBeNull();
    });

    it('keeps the screen the download started from while a run holds Your setup', async () => {
        const leftOn = await show('key', true);
        expect(await screen.findByText(t('setup.key.title'))).toBeTruthy();
        expect(leftOn.current).toBe('key');
    });
});
