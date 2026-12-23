// Copyright(C) 2026 Advanced Micro Devices, Inc. All rights reserved.
// SPDX-License-Identifier: MIT

import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { fireEvent, render, screen, within } from '@testing-library/react-native';
import type { ComponentProps, ReactNode } from 'react';
import { Platform, SectionList as RNSectionList } from 'react-native';
import { SafeAreaProvider } from 'react-native-safe-area-context';

import { createFakeClient } from '@/api/fake';
import { GaiaClientProvider } from '@/data';
import { useNotificationStore } from '@/state/notifications';
import { AX_FONT_SCALE, atFontScale } from '@/test-support/fontScale';
import { ThemeProvider } from '@/ui';

import { ChatDrawerContent } from './ChatDrawerContent';

jest.mock('expo-router', () => ({ useIsFocused: () => true, useRouter: () => ({ replace: jest.fn(), push: jest.fn() }) }));

const describeNative = Platform.OS === 'web' ? describe.skip : describe;

const wrap = ({ children }: { children: ReactNode }) => (
    <QueryClientProvider client={new QueryClient()}>
        <SafeAreaProvider initialMetrics={{ frame: { x: 0, y: 0, width: 390, height: 800 }, insets: { top: 0, left: 0, right: 0, bottom: 0 } }}>
            <ThemeProvider>{children}</ThemeProvider>
        </SafeAreaProvider>
    </QueryClientProvider>
);

beforeEach(() => jest.useFakeTimers({ advanceTimers: true }));
afterEach(() => {
    jest.useRealTimers();
    jest.restoreAllMocks();
});

describeNative('the drawer at AX5', () => {
    it('caps its navigation labels and the search field at 2x', async () => {
        atFontScale(AX_FONT_SCALE);
        await render(<ChatDrawerContent onSelect={() => {}} onClose={() => {}} onNewChat={() => {}} routeNames={['connectors']} />, { wrapper: wrap });
        expect(screen.getByText('New chat').props.maxFontSizeMultiplier).toBe(2);
        expect(screen.getByText('Connectors').props.maxFontSizeMultiplier).toBe(2);
        expect(screen.getByLabelText('Search chats').props.maxFontSizeMultiplier).toBe(2);
    });
});

describeNative('the drawer header', () => {
    it('shows the close button only when there is something to close', async () => {
        const view = await render(<ChatDrawerContent onSelect={() => {}} onClose={() => {}} routeNames={[]} />, { wrapper: wrap });
        expect(screen.getByLabelText('Collapse sidebar')).toBeTruthy();
        view.unmount();
        const second = await render(<ChatDrawerContent onSelect={() => {}} routeNames={[]} />, { wrapper: wrap });
        expect(screen.queryByLabelText('Collapse sidebar')).toBeNull();
        second.unmount();
    });
});

const session = (id: string, title: string) => ({
    id, title, created_at: '2026-11-14T00:00:00Z', updated_at: '2026-11-14T00:00:00Z', model: '', system_prompt: null, message_count: 1, document_ids: [],
});

async function mountList(props: Partial<ComponentProps<typeof ChatDrawerContent>> = {}) {
    const client = createFakeClient({ sessions: [session('a', 'Trip plan'), session('b', 'Taxes'), session('c', 'Recipes')] as never });
    const live = { running: ['b', 'c'], queued: [], awaiting: {}, prompting: [] };
    const queries = new QueryClient({ defaultOptions: { queries: { retry: false } } });
    const Wrapped = ({ children }: { children: ReactNode }) => (
        <QueryClientProvider client={queries}>
            <GaiaClientProvider client={client}>
                <SafeAreaProvider initialMetrics={{ frame: { x: 0, y: 0, width: 390, height: 800 }, insets: { top: 0, left: 0, right: 0, bottom: 0 } }}>
                    <ThemeProvider>{children}</ThemeProvider>
                </SafeAreaProvider>
            </GaiaClientProvider>
        </QueryClientProvider>
    );
    await render(
        <ChatDrawerContent onSelect={() => {}} onClose={() => {}} routeNames={['documents', 'skills', 'settings']} live={live} {...props} />,
        { wrapper: Wrapped },
    );
    try { await screen.findByText('Trip plan'); } catch (e) { require('fs').appendFileSync('/tmp/dbg.txt', JSON.stringify(screen.toJSON(), (k, v) => (k === 'style' ? undefined : v)).slice(0, 3000) + '\n\n'); throw e; }
}

describeNative('the drawer footer and header', () => {
    it('puts Settings, Notifications and a truncated Model in one row of buttons', async () => {
        await mountList();
        const footer = screen.getByTestId('drawer-footer');
        expect(within(footer).getByLabelText('Settings')).toBeTruthy();
        expect(within(footer).getByLabelText('Notifications')).toBeTruthy();
        const model = within(footer).getByTestId('model-status-pill');
        expect(model).toBeTruthy();
        expect(within(model).getAllByText(/./).some((n) => n.props.numberOfLines === 1)).toBe(true);
    });

    it('shows the Notifications badge', async () => {
        useNotificationStore.setState({ items: [{ id: 'n1', read: false }] } as never);
        await mountList();
        expect(screen.getByLabelText(/Notifications, 1 unread/)).toBeTruthy();
        useNotificationStore.setState({ items: [] } as never);
    });

    it('keeps Documents, Skills and the summary in the scrolling list header', async () => {
        await mountList();
        const list = screen.getByLabelText('Recent');
        expect(within(list).getByTestId('drawer-nav-documents')).toBeTruthy();
        expect(within(list).getByTestId('drawer-nav-skills')).toBeTruthy();
        expect(within(list).getByTestId('drawer-runs')).toBeTruthy();
        expect(within(screen.getByTestId('drawer-footer')).queryByTestId('drawer-nav-documents')).toBeNull();
    });

    it('scrolls to the first chat in a state and marks that row when its chip is tapped', async () => {
        const scroll = jest.spyOn(RNSectionList.prototype, 'scrollToLocation').mockImplementation(() => undefined);
        await mountList();
        const chip = screen.getByLabelText('2 chats working');
        await fireEvent.press(chip);
        expect(scroll).toHaveBeenCalledTimes(1);
        const args = scroll.mock.calls[0][0];
        expect(args.itemIndex).toBeGreaterThanOrEqual(0);
        expect(args.viewPosition).toBeLessThan(0.2);
        expect(screen.getAllByTestId('row-highlight')).toHaveLength(1);
    });
});
