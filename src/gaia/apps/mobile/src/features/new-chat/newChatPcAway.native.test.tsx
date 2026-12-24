// Copyright(C) 2026 Advanced Micro Devices, Inc. All rights reserved.
// SPDX-License-Identifier: MIT

import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { act, render, screen } from '@testing-library/react-native';
import { Platform } from 'react-native';
import { SafeAreaProvider } from 'react-native-safe-area-context';

import type { GaiaClient, StartScreen } from '@/api/client.types';
import { GaiaApiError, GaiaNetworkError } from '@/api/errors';
import { createFakeClient } from '@/api/fake';
import { GaiaClientProvider } from '@/data';
import { askAgainUnanswered } from '@/data/askAgain';
import { translator } from '@/i18n/useT';
import { usePcReachStore, type PcReach } from '@/state/pcReach';
import { ThemeProvider } from '@/ui';

import { NewChatScreen } from './NewChatScreen';

jest.mock('@/features/nav/ScreenHeader', () => ({ ScreenHeader: () => null }));
jest.mock('@/ui/controls/DotGrid', () => ({ DotGrid: () => null }));

const describeNative = Platform.OS === 'web' ? describe.skip : describe;
const t = translator('en');
const DIDNT_START = t('newChat.assistantUnavailable');
const refused = () => Promise.reject(new GaiaNetworkError('http://pc', new Error('refused')));

async function mount(reach: PcReach, over: Partial<GaiaClient> = {}) {
    usePcReachStore.setState({ reach });
    const client = Object.assign(createFakeClient(), over);
    const queryClient = new QueryClient({ defaultOptions: { queries: { retry: false } } });
    await render(
        <QueryClientProvider client={queryClient}>
            <GaiaClientProvider client={client}>
                <SafeAreaProvider initialMetrics={{ frame: { x: 0, y: 0, width: 390, height: 800 }, insets: { top: 0, left: 0, right: 0, bottom: 0 } }}>
                    <ThemeProvider>
                        <NewChatScreen onOpen={jest.fn()} onChooseDocuments={jest.fn()} />
                    </ThemeProvider>
                </SafeAreaProvider>
            </GaiaClientProvider>
        </QueryClientProvider>,
    );
    return { client, queryClient };
}
const settle = () => act(async () => void (await new Promise((resolve) => setTimeout(resolve, 50))));

describeNative('a new chat while the PC is away', () => {
    afterEach(() => usePcReachStore.setState({ reach: 'answered' }));

    it.each(['unknown', 'unreachable'] as const)('blames nothing on GAIA and offers what needs no PC from the first frame when the PC is %s', async (reach) => {
        await mount(reach, { getStartScreen: refused, getMemorySettings: refused });
        expect(screen.getByTestId('try-chips')).toBeTruthy();
        await settle();
        expect(screen.queryByText(DIDNT_START)).toBeNull();
        expect(screen.queryByTestId('memory-chip')).toBeNull();
        expect(screen.getByTestId('try-chips')).toBeTruthy();
    });

    it('takes the card away on a later drop', async () => {
        await mount('answered', { getStartScreen: () => Promise.reject(new GaiaApiError(500, 'no agent')) });
        await settle();
        expect(screen.getByText(DIDNT_START)).toBeTruthy();
        await act(async () => usePcReachStore.setState({ reach: 'unreachable' }));
        expect(screen.queryByText(DIDNT_START)).toBeNull();
    });

    it('brings in what the PC adds together, once it is back', async () => {
        let up = false;
        const fake = createFakeClient();
        const { queryClient } = await mount('unreachable', {
            getStartScreen: (options) => (up ? fake.getStartScreen(options) : refused()) as Promise<StartScreen>,
        });
        await settle();
        expect(screen.queryByTestId('memory-chip')).toBeNull();
        up = true;
        await act(async () => {
            usePcReachStore.setState({ reach: 'answered' });
            askAgainUnanswered(queryClient);
        });
        await settle();
        expect(screen.getByTestId('memory-chip')).toBeTruthy();
        expect(screen.getByTestId('try-chips')).toBeTruthy();
    });
});
