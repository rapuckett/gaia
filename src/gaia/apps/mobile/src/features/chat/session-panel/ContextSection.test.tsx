// Copyright(C) 2026 Advanced Micro Devices, Inc. All rights reserved.
// SPDX-License-Identifier: MIT

import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { fireEvent, render, screen } from '@testing-library/react-native';
import type { ReactNode } from 'react';
import { SafeAreaProvider } from 'react-native-safe-area-context';

import { createFakeClient } from '@/api/fake';
import { GaiaClientProvider } from '@/data';
import { ThemeProvider } from '@/ui';
import { tEn } from '@webui/i18n/translator';

import { ContextSection } from './ContextSection';
import { useSessionPanelStore } from './panelStore';
import { MeterSceneData, SessionPanelGalleryData } from './SessionPanelGallery';

describe('the under-the-hood numbers', () => {
    it('show the last turn, then the whole chat, and a tap reveals the exact value', async () => {
        useSessionPanelStore.getState().setSection('context', true);
        useSessionPanelStore.getState().setContextScope('turn');
        const client = createFakeClient({ chatPerformance: SessionPanelGalleryData.performance });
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
        await render(<ContextSection sessionId="s1" live={false} />, { wrapper: wrap });
        expect(await screen.findByText('Took')).toBeTruthy();
        expect(screen.queryByText('Turns measured')).toBeNull();

        await fireEvent.press(screen.getByText('This chat'));
        expect(await screen.findByText('Turns measured')).toBeTruthy();
        expect(screen.queryByText('Took')).toBeNull();

        const total = screen.getByLabelText('Total time: 96 s');
        await fireEvent.press(total);
        expect(screen.getByText(/96400 ms/)).toBeTruthy();
    });

    it('names each tappable value by its row, in seconds, with no raw tool id or newline', async () => {
        useSessionPanelStore.getState().setSection('context', true);
        useSessionPanelStore.getState().setContextScope('turn');
        const client = createFakeClient({ chatPerformance: SessionPanelGalleryData.performance });
        const queryClient = new QueryClient({ defaultOptions: { queries: { retry: false } } });
        await render(
            <QueryClientProvider client={queryClient}>
                <GaiaClientProvider client={client}>
                    <SafeAreaProvider initialMetrics={{ frame: { x: 0, y: 0, width: 390, height: 800 }, insets: { top: 0, left: 0, right: 0, bottom: 0 } }}>
                        <ThemeProvider>
                            <ContextSection sessionId="s1" live={false} />
                        </ThemeProvider>
                    </SafeAreaProvider>
                </GaiaClientProvider>
            </QueryClientProvider>,
        );
        await screen.findByText('Took');
        const buttons = screen.getAllByRole('button');
        const labels = buttons.map((b) => String(b.props.accessibilityLabel ?? ''));
        expect(labels.filter((l) => /\bms\b/.test(l))).toEqual([]);
        expect(labels.filter((l) => l.includes('\n'))).toEqual([]);
        expect(labels.filter((l) => l.includes('search_web'))).toEqual([]);
        expect(labels.some((l) => /^Took: \d/.test(l))).toBe(true);
        expect(buttons.some((b) => String(b.props.accessibilityLabel ?? '').startsWith('Measured by'))).toBe(false);
    });
});

describe('a context reading with no figure', () => {
    async function show(contextUsage: { available: false; reason: string; reason_code?: string; reason_detail?: string }) {
        useSessionPanelStore.getState().setSection('context', true);
        const client = createFakeClient({ contextUsage });
        const queryClient = new QueryClient({ defaultOptions: { queries: { retry: false } } });
        await render(
            <QueryClientProvider client={queryClient}>
                <GaiaClientProvider client={client}>
                    <SafeAreaProvider initialMetrics={{ frame: { x: 0, y: 0, width: 390, height: 800 }, insets: { top: 0, left: 0, right: 0, bottom: 0 } }}>
                        <ThemeProvider>
                            <ContextSection sessionId="s1" live={false} />
                        </ThemeProvider>
                    </SafeAreaProvider>
                </GaiaClientProvider>
            </QueryClientProvider>,
        );
    }

    it.each(['agent_too_old', 'remeasure_next_turn', 'not_answered_yet'] as const)('says %s in the interface language', async (code) => {
        const sentence = tEn(`ctx.reason.${code}`);
        await show({ available: false, reason: sentence, reason_code: code });
        expect(await screen.findByText(sentence)).toBeTruthy();
    });

    it.each([
        ['the agent', 'the tokenizer is not loaded'],
        ['a detail the sentence does not hold', 'Vulkan device lost'],
    ])('passes the PC\'s reason_detail through for a failed measurement (%s)', async (_label, detail) => {
        await show({ available: false, reason: 'GAIA could not measure this chat.', reason_code: 'measurement_failed', reason_detail: detail });
        expect(await screen.findByText(tEn('ctx.reason.measurement_failed', { detail }))).toBeTruthy();
    });

    it('shows an unknown reason as the PC sent it, kept left to right', async () => {
        await show({ available: false, reason: 'The agent crashed.', reason_code: 'something_new' });
        expect(await screen.findByText(/^[\u2066-\u2069]?The agent crashed\.[\u2066-\u2069]?$/)).toBeTruthy();
    });
});

describe('the context sizes', () => {
    it('read as one phrase each, so they flow and wrap as a sentence', async () => {
        useSessionPanelStore.getState().setSection('context', true);
        const client = createFakeClient({ contextUsage: { available: true, ...SessionPanelGalleryData.usage } });
        const queryClient = new QueryClient({ defaultOptions: { queries: { retry: false } } });
        await render(
            <QueryClientProvider client={queryClient}>
                <GaiaClientProvider client={client}>
                    <SafeAreaProvider initialMetrics={{ frame: { x: 0, y: 0, width: 390, height: 800 }, insets: { top: 0, left: 0, right: 0, bottom: 0 } }}>
                        <ThemeProvider>
                            <ContextSection sessionId="s1" live={false} />
                        </ThemeProvider>
                    </SafeAreaProvider>
                </GaiaClientProvider>
            </QueryClientProvider>,
        );
        const iso = '[\\u2066-\\u2069]?';
        expect(await screen.findByText(new RegExp(`^${iso}27K${iso} of ${iso}66K${iso} tokens$`))).toBeTruthy();
        expect(screen.getByText(new RegExp(`^GAIA uses ${iso}66K${iso} of the model's ${iso}131K${iso}$`))).toBeTruthy();
    });
});

describe("the panel-from-meter scene's fixture", () => {
    it('has parts that sum to its used total, the same last request, and Free as the window less used', () => {
        const { usage, performance, contextFit: fit } = MeterSceneData;
        expect(usage.system + usage.tools + usage.documents + usage.history + usage.query).toBe(usage.used);
        expect(usage.categories!.reduce((n, c) => n + c.tokens, 0)).toBe(usage.used);
        expect(performance.turns[0]!.last_prompt_tokens).toBe(usage.used);
        expect(Math.round((usage.used / usage.window) * 100)).toBe(72);
        expect(usage.window - usage.used).toBe(18356);
        const chatHistory = fit.local ? fit.history_tokens : -1;
        expect(chatHistory).toBe(usage.history + usage.query);
        expect(chatHistory).toBeLessThan(usage.used);
    });

    it('leaves the shared context fit as the other scenes use it', () => {
        const fit = SessionPanelGalleryData.contextFit;
        expect(fit.local ? fit.history_tokens : -1).toBe(56000);
        expect(SessionPanelGalleryData.usage.used).toBe(26820);
    });

    it('says a local turn ran "On your PC", not "On this PC"', async () => {
        useSessionPanelStore.getState().setSection('context', true);
        useSessionPanelStore.getState().setContextScope('turn');
        const perf = SessionPanelGalleryData.performance;
        const turns = perf.turns.map((x) => ({ ...x, cost: { kind: 'local' as const, usd: null } }));
        const client = createFakeClient({ chatPerformance: { ...perf, turns } });
        const queryClient = new QueryClient({ defaultOptions: { queries: { retry: false } } });
        await render(
            <QueryClientProvider client={queryClient}>
                <GaiaClientProvider client={client}>
                    <SafeAreaProvider initialMetrics={{ frame: { x: 0, y: 0, width: 390, height: 800 }, insets: { top: 0, left: 0, right: 0, bottom: 0 } }}>
                        <ThemeProvider>
                            <ContextSection sessionId="s1" live={false} />
                        </ThemeProvider>
                    </SafeAreaProvider>
                </GaiaClientProvider>
            </QueryClientProvider>,
        );
        expect(await screen.findByText('Where it ran')).toBeTruthy();
        expect(screen.getByText(/On your PC/)).toBeTruthy();
        expect(screen.queryByText(/On this PC/)).toBeNull();
    });
});
