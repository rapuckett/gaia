// Copyright(C) 2026 Advanced Micro Devices, Inc. All rights reserved.
// SPDX-License-Identifier: MIT

import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { act, fireEvent, render, screen, waitFor } from '@testing-library/react-native';
import type { ReactNode } from 'react';
import { Platform } from 'react-native';
import { SafeAreaProvider } from 'react-native-safe-area-context';

import type { FakeGaiaClient } from '@/api/fake';
import { GaiaClientProvider } from '@/data';
import { ThemeProvider } from '@/ui';
import { SheetHost } from '@/ui/overlays/SheetHost';
import { sheetStore } from '@/ui/overlays/sheetStore';

import { USAGE_SCENES, usageSceneClient } from './devScenes';
import { UsageScreen } from './UsageScreen';

// The web jest project can't load react-native-svg; the drawing isn't what is under test.
jest.mock('react-native-svg', () => {
    const shape = ({ children }: { children?: never }) => children ?? null;
    return { __esModule: true, default: shape, Circle: shape, G: shape, Line: shape, Path: shape, Rect: shape };
});

const describeNative = Platform.OS === 'web' ? describe.skip : describe;

function setup(scene: string) {
    const client = usageSceneClient(USAGE_SCENES[scene]!);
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
    return { client: client as FakeGaiaClient, wrapper };
}

describeNative('UsageScreen', () => {
    afterEach(() => act(() => sheetStore.reset()));

    it('prices nothing until asked: Run on this PC replaces the saved tile, and Don\'t price is a choice', async () => {
        const { wrapper } = setup('mix');
        await render(<UsageScreen onBack={() => {}} />, { wrapper });
        await screen.findByTestId('usage-kpi-tokens');
        expect(screen.getByTestId('usage-kpi-local-tokens')).toHaveTextContent(/Run on your PC/);
        expect(screen.queryByTestId('usage-kpi-saved')).toBeNull();
        expect(screen.queryByTestId('usage-saved')).toBeNull();
    });

    it('sums the tokens chart up in one label, and a tap on a bar shows that day', async () => {
        const { wrapper } = setup('mix');
        await render(<UsageScreen onBack={() => {}} />, { wrapper });
        const chart = await screen.findByTestId('usage-tokens-chart');
        expect(chart.props.accessibilityLabel).toMatch(/^Tokens per day, last 30 days: .+, \d+% on your PC\.$/);

        await fireEvent(chart, 'layout', { nativeEvent: { layout: { width: 390, height: 168, x: 0, y: 0 } } });
        const touch = await screen.findByTestId('usage-tokens-chart-touch');
        expect(screen.getByTestId('usage-picked-day')).toHaveTextContent('Tap a bar to see that day.');
        await fireEvent.press(touch, { nativeEvent: { locationX: 120 } });
        expect(screen.getByTestId('usage-picked-day')).toHaveTextContent(/On your PC .+ · Cloud .+/);
        await fireEvent.press(touch, { nativeEvent: { locationX: 120 } });
        expect(screen.getByTestId('usage-picked-day')).not.toHaveTextContent(/Cloud/);
    });

    it('keeps a price the person picked, and reads unset as no price', async () => {
        const { client, wrapper } = setup('mix');
        const { rate_cards } = await client.getUsage(30);
        await render(<UsageScreen onBack={() => {}} initialPrice={rate_cards[0].model} />, { wrapper });
        expect(await screen.findByTestId('usage-kpi-saved')).toBeTruthy();
        expect(screen.queryByTestId('usage-kpi-local-tokens')).toBeNull();
    });

    it('says reuse is unknown instead of pricing a reused row', async () => {
        const { client, wrapper } = setup('reuse-unknown');
        const { rate_cards } = await client.getUsage(30);
        await render(<UsageScreen onBack={() => {}} initialPrice={rate_cards[0].model} />, { wrapper });
        expect(await screen.findByTestId('usage-reuse-unknown')).toBeTruthy();
        expect(screen.queryByText('reused')).toBeNull();
        expect(screen.getByText('new')).toBeTruthy();
    });

    it('asks before it clears the history, then shows the empty state', async () => {
        const { client, wrapper } = setup('data');
        await render(<UsageScreen onBack={() => {}} />, { wrapper });
        await fireEvent.press(await screen.findByTestId('usage-clear'));
        expect(client.usageClears.count).toBe(0);
        expect(await screen.findByText('Forget the usage history? Your chats stay.')).toBeTruthy();
        await fireEvent.press(screen.getByText('Clear'));
        await waitFor(() => expect(client.usageClears.count).toBe(1));
        expect(await screen.findByText(/No answers in the last 30 days/)).toBeTruthy();
    });

    it('shows the PC\'s reason and a retry when the read fails', async () => {
        const { wrapper } = setup('error');
        await render(<UsageScreen onBack={() => {}} />, { wrapper });
        expect(await screen.findByText(/Usage is unavailable \(example reason/)).toBeTruthy();
        expect(screen.getByText('Try again')).toBeTruthy();
    });
});
