// Copyright(C) 2026 Advanced Micro Devices, Inc. All rights reserved.
// SPDX-License-Identifier: MIT

import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { act, fireEvent, render, screen } from '@testing-library/react-native';
import { AccessibilityInfo, Platform } from 'react-native';

import { createFakeClient } from '@/api/fake';
import type { Message } from '@/api/client.types';
import { GaiaClientProvider } from '@/data';
import { FileScopeContext } from '@/features/files/scopeContext';
import { translator } from '@/i18n/useT';
import { ThemeProvider, useAppearance } from '@/ui';
import { SheetHost } from '@/ui/overlays/SheetHost';

import { AssistantBubble } from './AssistantBubble';

jest.mock('expo-constants', () => ({ __esModule: true, default: { expoConfig: { version: 'test' } } }));
jest.mock('expo-clipboard', () => ({ setStringAsync: jest.fn(() => Promise.resolve(true)) }));
jest.mock('react-native-safe-area-context', () => ({ useSafeAreaInsets: () => ({ top: 0, bottom: 0, left: 0, right: 0 }) }));

const t = translator('en');

const reply = (stats?: Message['stats']): Message => ({
    id: 2,
    session_id: 's',
    role: 'assistant',
    content: 'A plain answer.',
    created_at: '2026-11-13T14:05:09Z',
    rag_sources: null,
    stats,
});

const STATS = { seconds: 12, tokens_per_second: 20, time_to_first_token: 2, input_tokens: 10, output_tokens: 10 } as Message['stats'];

const show = (message: Message, streaming = false) =>
    render(
        <QueryClientProvider client={new QueryClient({ defaultOptions: { queries: { retry: false } } })}>
            <GaiaClientProvider client={createFakeClient({}) as never}>
                <ThemeProvider>
                    <SheetHost>
                        <FileScopeContext.Provider value="s">
                            <AssistantBubble message={message} streaming={streaming} latencyMs={message.stats ? 12000 : undefined} />
                        </FileScopeContext.Provider>
                    </SheetHost>
                </ThemeProvider>
            </GaiaClientProvider>
        </QueryClientProvider>,
    );

const openMenu = async () => {
    fireEvent(screen.getByText(/A plain answer/), 'longPress');
    await screen.findByText(t('msg.copy'));
};

const describeNative = Platform.OS === 'web' ? describe.skip : describe;

describeNative('AssistantBubble answer stats', () => {
    beforeEach(() => useAppearance.setState({ showAnswerStats: false }));

    it('hides the stats by default', async () => {
        await show(reply(STATS));
        expect(screen.queryByTestId('answer-footer')).toBeNull();
    });

    it('shows the stats under every reply with the setting on, and drops the menu item', async () => {
        useAppearance.setState({ showAnswerStats: true });
        await show(reply(STATS));
        expect(await screen.findByTestId('answer-footer')).toBeTruthy();
        await openMenu();
        expect(screen.queryByText(t('mobileApp.reply.stats.show'))).toBeNull();
    });

    it('opens and closes the stats from the menu item, announcing them once', async () => {
        const announce = jest.spyOn(AccessibilityInfo, 'announceForAccessibility').mockImplementation(() => undefined);
        await show(reply(STATS));
        await openMenu();
        await act(async () => {
            fireEvent.press(screen.getByText(t('mobileApp.reply.stats.show')));
        });
        expect(await screen.findByTestId('answer-footer')).toBeTruthy();
        expect(announce).toHaveBeenCalledTimes(1);
        await openMenu();
        expect(screen.getByText(t('mobileApp.reply.stats.hide'))).toBeTruthy();
        announce.mockRestore();
    });

    it('has no menu item while the reply is running', async () => {
        await show(reply(STATS), true);
        fireEvent(screen.getByText(/A plain answer/), 'longPress');
        await new Promise((r) => setTimeout(r, 50));
        expect(screen.queryByText(t('mobileApp.reply.stats.show'))).toBeNull();
    });

    it('has no menu item when there is nothing to show', async () => {
        await show(reply(undefined));
        await openMenu();
        expect(screen.queryByText(t('mobileApp.reply.stats.show'))).toBeNull();
    });
});
