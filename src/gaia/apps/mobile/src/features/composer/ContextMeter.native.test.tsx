// Copyright(C) 2026 Advanced Micro Devices, Inc. All rights reserved.
// SPDX-License-Identifier: MIT

import { fireEvent, render, screen } from '@testing-library/react-native';
import { Platform } from 'react-native';
import { SafeAreaProvider } from 'react-native-safe-area-context';

import { QueryClient, QueryClientProvider } from '@tanstack/react-query';

import type { ContextUsage } from '@/api/client.types';
import { createFakeClient } from '@/api/fake';
import { GaiaClientProvider } from '@/data';
import { UIProvider } from '@/ui';

import { ContextMeter, ContextWarning, type ContextMeterProps } from './ContextMeter';

const describeNative = Platform.OS === 'web' ? describe.skip : describe;
const opts = { includeHiddenElements: true };

const usage = (pct: number, over: Partial<ContextUsage> = {}): ContextUsage =>
    ({
        window: 100,
        used: pct,
        reply_reserve: 0,
        system: 0,
        tools: 0,
        documents: 0,
        history: 0,
        query: 0,
        turns_in_view: 1,
        turns_hidden: 0,
        at_risk: [],
        model_window: null,
        tokenizer: { exact: true, model: 'm' },
        ...over,
    }) as unknown as ContextUsage;

const shown = (u: ContextUsage | null, extra: Partial<ContextMeterProps> = {}) =>
    render(
        <SafeAreaProvider initialMetrics={{ frame: { x: 0, y: 0, width: 390, height: 800 }, insets: { top: 0, left: 0, right: 0, bottom: 0 } }}>
            <UIProvider>
                <ContextMeter usage={u} {...extra} />
            </UIProvider>
        </SafeAreaProvider>,
    );

describeNative('ContextMeter', () => {
    it('shows at any fill, even 0%', async () => {
        await shown(usage(0));
        expect(screen.getByTestId('context-meter', opts)).toBeTruthy();
        await screen.unmount();
        await shown(usage(10));
        expect(screen.getByTestId('context-meter', opts)).toBeTruthy();
    });

    it('names the online provider when it counted the total', async () => {
        await shown(usage(10, { measured: { source: 'provider', prompt_tokens: 8, completion_tokens: 2 } }), { initialOpen: true });
        expect(screen.getByText(/counted by the online provider/, opts)).toBeTruthy();
    });

    it('is not rendered when nothing is measured yet', async () => {
        await shown(null);
        expect(screen.queryByTestId('context-meter', opts)).toBeNull();
    });

    it('shows the percentage and the aria text above half', async () => {
        await shown(usage(72));
        const meter = screen.getByTestId('context-meter', opts);
        expect(meter.props.accessibilityLabel).toBe('Context 72% full: 72 of 100 tokens');
        expect(screen.getAllByText(/72%/, opts).length).toBeGreaterThan(0);
    });

    it('stays shown when turns are at risk', async () => {
        await shown(usage(20, { at_risk: ['q'] }));
        expect(screen.getByTestId('context-meter', opts)).toBeTruthy();
    });

    it('the breakdown counts summarized turns apart from hidden ones', async () => {
        await shown(usage(72, { turns_in_view: 3, turns_summarized: 8, turns_hidden: 0 }), { initialOpen: true });
        expect(screen.getByText(/8 older are summarized/, opts)).toBeTruthy();
        expect(screen.queryByText(/out of view/, opts)).toBeNull();
    });

    it('"Change context size" opens the panel at the size picker', async () => {
        const onChangeSize = jest.fn();
        await shown(usage(72), { initialOpen: true, onChangeSize });
        await fireEvent.press(screen.getByTestId('context-change-size', opts));
        expect(onChangeSize).toHaveBeenCalledTimes(1);
    });

    it('the long-chat banner says GAIA will summarize where the chat summarizes', async () => {
        const client = createFakeClient({ contextFit: { model: null, local: false, summaries: { available: true, blocker: null } } });
        await render(
            <QueryClientProvider client={new QueryClient({ defaultOptions: { queries: { retry: false } } })}>
                <GaiaClientProvider client={client}>
                    <SafeAreaProvider initialMetrics={{ frame: { x: 0, y: 0, width: 390, height: 800 }, insets: { top: 0, left: 0, right: 0, bottom: 0 } }}>
                        <UIProvider>
                            <ContextWarning usage={usage(80, { at_risk: ['q'] })} sessionId="s1" />
                        </UIProvider>
                    </SafeAreaProvider>
                </GaiaClientProvider>
            </QueryClientProvider>,
        );
        expect(await screen.findByText(/GAIA will soon summarize its oldest turns/, opts)).toBeTruthy();
    });
});

describeNative('ContextMeter measured load', () => {
    it("says the total is Lemonade's own count and lists thinking and other parts", async () => {
        const measured = { source: 'lemonade', prompt_tokens: 80, completion_tokens: 5 } as const;
        await shown(usage(80, { measured, thinking: 7, other: 3 }), { initialOpen: true });
        expect(screen.getByText('Thinking', opts)).toBeTruthy();
        expect(screen.getByText('Formatting and other', opts)).toBeTruthy();
        expect(screen.getByText(/Total counted by Lemonade on the latest request/, opts)).toBeTruthy();
    });
});
