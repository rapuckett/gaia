// Copyright(C) 2026 Advanced Micro Devices, Inc. All rights reserved.
// SPDX-License-Identifier: MIT

import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { act, render, screen } from '@testing-library/react-native';
import { Platform } from 'react-native';
import { SafeAreaProvider } from 'react-native-safe-area-context';

import type { SystemStatus } from '@/api/client.types';
import { GaiaNetworkError } from '@/api/errors';
import { createFakeClient } from '@/api/fake';
import { GaiaClientProvider } from '@/data';
import { PcReachHost } from '@/features/setup/PcReachHost';
import { UnreachableHost } from '@/features/unreachable/UnreachableHost';
import { translator } from '@/i18n/useT';
import { useUnreachableSignStore } from '@/state/unreachableSign';
import { ThemeProvider } from '@/ui';
import { SheetHost } from '@/ui/overlays/SheetHost';

import { ChatDrawerContent } from './ChatDrawerContent';

jest.mock('expo-router', () => ({ useIsFocused: () => true, useRouter: () => ({ replace: jest.fn(), push: jest.fn() }) }));

const describeNative = Platform.OS === 'web' ? describe.skip : describe;
const t = translator('en');
const CALM = t('mobileApp.chats.listUnavailable');
const chat = { id: 'a', title: 'Trip plan', created_at: '2026-11-14T00:00:00Z', updated_at: '2026-11-14T00:00:00Z', model: '', system_prompt: null, message_count: 1, document_ids: [] };

describeNative('the open drawer when the PC comes back', () => {
    beforeEach(() => jest.useFakeTimers());
    afterEach(() => jest.useRealTimers());

    it('keeps the calm line until the chats are there, never the old failure, and closes the PC line instead of cutting it', async () => {
        let up = false;
        const client = createFakeClient({ sessions: [chat] as never });
        const refused = () => Promise.reject(new GaiaNetworkError('http://pc', new Error('refused')));
        const status = { lemonade_running: true, context_size_sufficient: true, init_state: 'ready', download_progress: null } as unknown as SystemStatus;
        const list = client.listSessions.bind(client);
        client.getSystemStatus = () => (up ? Promise.resolve(status) : refused());
        client.listSessions = async (options) => {
            if (!up) return refused();
            await new Promise((resolve) => setTimeout(resolve, 300));
            return list(options);
        };
        await render(
            <QueryClientProvider client={new QueryClient({ defaultOptions: { queries: { retry: false } } })}>
                <GaiaClientProvider client={client}>
                    <SafeAreaProvider initialMetrics={{ frame: { x: 0, y: 0, width: 390, height: 800 }, insets: { top: 0, left: 0, right: 0, bottom: 0 } }}>
                        <ThemeProvider>
                            <SheetHost>
                                <PcReachHost />
                                <UnreachableHost />
                                <ChatDrawerContent onSelect={() => {}} onClose={() => {}} routeNames={[]} />
                            </SheetHost>
                        </ThemeProvider>
                    </SafeAreaProvider>
                </GaiaClientProvider>
            </QueryClientProvider>,
        );
        const step = () => act(async () => void (await jest.advanceTimersByTimeAsync(20)));
        for (let i = 0; i < 250; i += 1) await step();
        expect(screen.getByText(CALM)).toBeTruthy();
        expect(screen.getByTestId('unreachable-drawer-sign')).toBeTruthy();

        up = true;
        const seen: string[] = [];
        let lineAfterAnswer = 0;
        for (let i = 0; i < 1_500 && !(screen.queryByText('Trip plan') && !screen.queryByTestId('unreachable-drawer-sign')); i += 1) {
            const now = screen.queryByText('Trip plan') ? 'chats' : screen.queryByText(CALM) ? 'calm' : screen.queryAllByRole('alert').length ? 'failure' : 'other';
            if (seen.at(-1) !== now) seen.push(now);
            if (screen.queryByTestId('unreachable-drawer-sign', { includeHiddenElements: true }) && !useUnreachableSignStore.getState().shown) lineAfterAnswer += 1;
            await step();
        }
        expect(seen.filter((s) => s !== 'chats')).toEqual(['calm']);
        expect(screen.getByText('Trip plan')).toBeTruthy();
        // Still there, closing, for several of the 20 ms steps after the sign went.
        expect(lineAfterAnswer).toBeGreaterThanOrEqual(5);
        expect(screen.queryByTestId('unreachable-drawer-sign')).toBeNull();
    });
});
