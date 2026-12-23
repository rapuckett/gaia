// Copyright(C) 2026 Advanced Micro Devices, Inc. All rights reserved.
// SPDX-License-Identifier: MIT

import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { fireEvent, render, screen, waitFor } from '@testing-library/react-native';
import type { ReactNode } from 'react';
import { Platform } from 'react-native';
import { SafeAreaProvider } from 'react-native-safe-area-context';

import { tEn } from '@webui/i18n/translator';

import type { SpendingReport } from '@/api/client.types';
import { createFakeClient } from '@/api/fake';
import { GaiaClientProvider } from '@/data';
import { ThemeProvider } from '@/ui';

import { CloudSpending } from './CloudSpending';

// The web project's renderer can't mount react-native-web's DOM.
const describeNative = Platform.OS === 'web' ? describe.skip : describe;

const REPORT: SpendingReport = {
    month: '2026-11', total_usd: 1.5, turns: 3, unpriced_turns: 0, unreported_turns: 0,
    limit_usd: null, state: 'no_limit', by_model: [], price_source: '', may_raise: false,
};

async function mount(spending: SpendingReport) {
    const client = createFakeClient({ spending });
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
    await render(<CloudSpending />, { wrapper: wrap });
    return { client, queryClient, input: await screen.findByTestId('spend-limit-input') };
}

describeNative('CloudSpending', () => {
    it('saving the limit sends the PUT, and bad input is refused with a message', async () => {
        const { client, queryClient, input } = await mount(REPORT);

        await fireEvent.changeText(input, '-5');
        await screen.findByText('Enter an amount above zero, like 20.');
        await fireEvent.press(screen.getByTestId('spend-limit-save'));
        expect(await screen.findByText(tEn('formNeed.spendAmount'))).toBeTruthy();
        expect(client.spendingLimitSets).toEqual([]);

        await fireEvent.changeText(input, '20');
        await waitFor(() => expect(screen.getByTestId('spend-limit-save')).toBeEnabled());
        await fireEvent.press(screen.getByTestId('spend-limit-save'));
        await waitFor(() => expect(client.spendingLimitSets).toEqual([20]));
        await screen.findByText(/of your .*\$20\.00.* limit/);
        queryClient.clear();
    });

    it('lets a phone that may not raise the limit only lower it, and says so', async () => {
        const { client, queryClient, input } = await mount({ ...REPORT, total_usd: 20.3, limit_usd: 20, state: 'reached' });

        expect(screen.getByText(tEn('settings.spend.phoneLowerOnly'))).toBeTruthy();
        expect(screen.queryByText(tEn('settings.spend.allow'))).toBeNull();
        expect(screen.queryByTestId('spend-limit-remove')).toBeNull();

        await fireEvent.changeText(input, '30');
        expect(screen.getByTestId('spend-limit-save')).toBeDisabled();
        await fireEvent.changeText(input, '');
        expect(screen.getByTestId('spend-limit-save')).toBeDisabled();

        await fireEvent.changeText(input, '10');
        await waitFor(() => expect(screen.getByTestId('spend-limit-save')).toBeEnabled());
        await fireEvent.press(screen.getByTestId('spend-limit-save'));
        await waitFor(() => expect(client.spendingLimitSets).toEqual([10]));
        queryClient.clear();
    });

    it('offers raising, removing and allowing more where the PC allows it', async () => {
        const { queryClient, input } = await mount({ ...REPORT, total_usd: 20.3, limit_usd: 20, state: 'reached', may_raise: true });

        expect(screen.getByText(tEn('settings.spend.allow'))).toBeTruthy();
        expect(screen.getByTestId('spend-limit-remove')).toBeTruthy();
        expect(screen.queryByText(tEn('settings.spend.phoneLowerOnly'))).toBeNull();

        await fireEvent.changeText(input, '30');
        await waitFor(() => expect(screen.getByTestId('spend-limit-save')).toBeEnabled());
        queryClient.clear();
    });
});
