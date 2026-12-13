// Copyright(C) 2026 Advanced Micro Devices, Inc. All rights reserved.
// SPDX-License-Identifier: MIT

import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { render, screen, within } from '@testing-library/react-native';
import type { ReactNode } from 'react';
import { Dimensions, Platform, StyleSheet } from 'react-native';
import { SafeAreaProvider } from 'react-native-safe-area-context';

import { createFakeClient } from '@/api/fake';
import { GaiaClientProvider } from '@/data';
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

afterEach(() => jest.restoreAllMocks());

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
        const second = await render(<ChatDrawerContent onSelect={() => {}} routeNames={[]} />, { wrapper: wrap });
        expect(screen.queryByLabelText('Collapse sidebar')).toBeNull();
        second.unmount();
    });
});

describeNative('the drawer on a short screen', () => {
    const NAV = ['memory', 'usage', 'schedules', 'connectors', 'documents', 'skills', 'settings'];
    const makeSessions = () => Array.from({ length: 4 }, (_, i) => ({
        id: `s${i}`, title: `Chat number ${i}`, created_at: new Date().toISOString(), updated_at: new Date().toISOString(),
        model: 'm', system_prompt: null, message_count: 2, document_ids: [],
    }));
    const show = async (height: number) => {
        Dimensions.set({ window: { width: 375, height, scale: 2, fontScale: 1 } });
        const queryClient = new QueryClient({ defaultOptions: { queries: { retry: false } } });
        const client = createFakeClient({ sessions: makeSessions() });
        const stable = ({ children }: { children: ReactNode }) => (
            <QueryClientProvider client={queryClient}>
                <GaiaClientProvider client={client}>
                    <SafeAreaProvider initialMetrics={{ frame: { x: 0, y: 0, width: 375, height }, insets: { top: 0, left: 0, right: 0, bottom: 0 } }}>
                        <ThemeProvider>{children}</ThemeProvider>
                    </SafeAreaProvider>
                </GaiaClientProvider>
            </QueryClientProvider>
        );
        return render(<ChatDrawerContent onSelect={() => {}} onClose={() => {}} onNewChat={() => {}} routeNames={NAV} />, { wrapper: stable });
    };

    it.each([568, 667])('lays the nav out as two-column tiles at height %i', async (height) => {
        await show(height);
        expect(await screen.findByText('Chat number 0')).toBeTruthy();
        // New chat plus six destinations is four rows; Settings and Notifications share one footer row.
        expect(within(screen.getByTestId('drawer-nav-grid')).getAllByTestId('drawer-nav-grid-row')).toHaveLength(4);
        expect(within(screen.getByTestId('drawer-footer-grid')).getAllByTestId('drawer-footer-grid-row')).toHaveLength(1);
        for (const name of ['New chat', 'Memory', 'Connectors', 'Skills', 'Settings', 'Notifications']) {
            expect(screen.getByRole('button', { name })).toBeTruthy();
        }
        expect(StyleSheet.flatten(screen.getByTestId('drawer-footer').props.style).borderTopWidth).toBe(StyleSheet.hairlineWidth);
    });

    it('keeps the one-row-per-destination list on a regular phone', async () => {
        await show(800);
        expect(await screen.findByText('Chat number 0')).toBeTruthy();
        expect(screen.queryByTestId('drawer-nav-grid')).toBeNull();
        expect(screen.queryByTestId('drawer-footer-grid')).toBeNull();
        expect(StyleSheet.flatten(screen.getByTestId('drawer-footer').props.style).borderTopWidth).toBeUndefined();
    });
});
