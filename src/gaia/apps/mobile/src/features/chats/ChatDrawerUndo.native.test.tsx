// Copyright(C) 2026 Advanced Micro Devices, Inc. All rights reserved.
// SPDX-License-Identifier: MIT

import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { act, fireEvent, render, screen } from '@testing-library/react-native';
import type { ReactNode } from 'react';
import { AccessibilityInfo, AppState, Platform } from 'react-native';
import { SafeAreaProvider } from 'react-native-safe-area-context';

import { createFakeClient } from '@/api/fake';
import { GaiaClientProvider } from '@/data';
import { ThemeProvider } from '@/ui';
import { SheetHost } from '@/ui/overlays/SheetHost';
import { motion } from '@/ui/tokens/generated';
import { CHAT_DELETE_UNDO_MS } from '@webui/utils/undo';

import { ChatDrawerContent } from './ChatDrawerContent';

const mockReplace = jest.fn();
jest.mock('expo-router', () => ({ useIsFocused: () => true, useRouter: () => ({ replace: mockReplace, push: jest.fn() }) }));
jest.mock('expo-constants', () => ({ __esModule: true, default: { expoConfig: { version: 'test' } } }));

const describeNative = Platform.OS === 'web' ? describe.skip : describe;

const session = (id: string, title: string) => ({
    id, title, created_at: '2026-11-14T00:00:00Z', updated_at: '2026-11-14T00:00:00Z', model: '', system_prompt: null, message_count: 1, document_ids: [],
});
const advance = (ms: number) => act(async () => { jest.advanceTimersByTime(ms); });

let openOther: (id: string | null, route?: string | null) => void = () => undefined;
let appStateHandlers: ((state: string) => void)[] = [];

async function mount(deleteSessionErrors: Record<string, Error> = {}, activeId: string | null = null) {
    const client = createFakeClient({ sessions: [session('a', 'Trip plan'), session('b', 'Taxes')] as never, deleteSessionErrors });
    const wrapper = ({ children }: { children: ReactNode }) => (
        <QueryClientProvider client={new QueryClient({ defaultOptions: { queries: { retry: false } } })}>
            <GaiaClientProvider client={client}>
                <SafeAreaProvider initialMetrics={{ frame: { x: 0, y: 0, width: 375, height: 667 }, insets: { top: 0, left: 0, right: 0, bottom: 0 } }}>
                    <ThemeProvider>
                        <SheetHost>{children}</SheetHost>
                    </ThemeProvider>
                </SafeAreaProvider>
            </GaiaClientProvider>
        </QueryClientProvider>
    );
    const drawer = (id: string | null, route: string | null = null) => <ChatDrawerContent activeId={id} activeRoute={route} onSelect={jest.fn()} onClose={jest.fn()} routeNames={[]} />;
    const view = await render(drawer(activeId), { wrapper });
    openOther = (id, route) => view.rerender(drawer(id, route));
    await screen.findByText('Trip plan');
    return client;
}

async function deleteTripPlan() {
    await fireEvent.press(screen.getByLabelText('More actions for Trip plan'));
    await fireEvent.press(await screen.findByText('Delete'));
    await fireEvent.press(await screen.findByText(/Tap again/));
    // The sheet's closing animation has to finish before the bar behind it is reachable.
    await advance(600);
}

beforeEach(() => {
    jest.useFakeTimers({ advanceTimers: true });
    appStateHandlers = [];
    mockReplace.mockClear();
    jest.spyOn(AppState, 'addEventListener').mockImplementation(((type: string, handler: (state: string) => void) => {
        if (type === 'change') appStateHandlers.push(handler);
        return { remove: () => undefined };
    }) as never);
    jest.spyOn(AccessibilityInfo, 'announceForAccessibility').mockImplementation(() => undefined);
});
afterEach(() => {
    jest.useRealTimers();
    jest.restoreAllMocks();
});

describeNative('deleting a chat from the drawer', () => {
    it('fades the row, offers Undo, and deletes on the server only when the hold ends', async () => {
        const client = await mount();
        await deleteTripPlan();
        expect(screen.queryByText('Trip plan')).toBeNull();
        expect(screen.getByText('Taxes')).toBeTruthy();
        expect(screen.getByText('Chat deleted')).toBeTruthy();
        expect(client.deletedSessions).toEqual([]);
        // A chat waits the desktop's 10 s, past the usual hold; real time also ticks this clock.
        await advance(motion.undoHold);
        expect(client.deletedSessions).toEqual([]);
        await advance(CHAT_DELETE_UNDO_MS - motion.undoHold);
        expect(client.deletedSessions).toEqual(['a']);
    });

    it('Undo puts the row back and sends nothing', async () => {
        const client = await mount();
        await deleteTripPlan();
        await fireEvent.press(screen.getByRole('button', { name: 'Undo' }));
        expect(screen.getByText('Trip plan')).toBeTruthy();
        await advance(20_000);
        expect(client.deletedSessions).toEqual([]);
    });

    it('backgrounding the app during the hold deletes at once', async () => {
        const client = await mount();
        await deleteTripPlan();
        await act(async () => appStateHandlers.forEach((h) => h('background')));
        expect(client.deletedSessions).toEqual(['a']);
    });

    it('a second delete during the hold deletes the first at once', async () => {
        const client = await mount();
        await deleteTripPlan();
        await fireEvent.press(screen.getByLabelText('More actions for Taxes'));
        await fireEvent.press(await screen.findByText('Delete'));
        await fireEvent.press(await screen.findByText(/Tap again/));
        await advance(600);
        expect(client.deletedSessions).toEqual(['a']);
        expect(screen.queryByText('Taxes')).toBeNull();
    });

    it('a failed delete shows the reason with Try again, and the chat is back in the list', async () => {
        const client = await mount({ a: new Error('PC unreachable') });
        await deleteTripPlan();
        await advance(CHAT_DELETE_UNDO_MS);
        expect(client.deletedSessions).toEqual([]);
        expect(screen.getByText(/Couldn't delete this chat/)).toBeTruthy();
        expect(screen.getByRole('button', { name: 'Try again' })).toBeTruthy();
        expect(screen.getByText('Trip plan')).toBeTruthy();
    });

    it('deleting the open chat leaves it at once; Undo restores the row and goes back to it', async () => {
        const client = await mount({}, 'a');
        await deleteTripPlan();
        expect(mockReplace).toHaveBeenCalledTimes(1);
        expect(mockReplace).toHaveBeenLastCalledWith('/');
        expect(client.deletedSessions).toEqual([]);
        // The route changed to the new-chat screen, so the drawer no longer has an open chat.
        await act(async () => openOther(null));
        await fireEvent.press(screen.getByRole('button', { name: 'Undo' }));
        expect(screen.getByText('Trip plan')).toBeTruthy();
        expect(mockReplace).toHaveBeenCalledTimes(2);
        expect(mockReplace).toHaveBeenLastCalledWith({ pathname: '/chat/[id]', params: { id: 'a' } });
    });

    it('Undo after another chat was opened restores the row without navigating', async () => {
        await mount({}, 'a');
        await deleteTripPlan();
        expect(mockReplace).toHaveBeenCalledTimes(1);
        // The person opened Taxes meanwhile: the drawer now reports it as the open chat.
        await act(async () => openOther('b'));
        await fireEvent.press(screen.getByRole('button', { name: 'Undo' }));
        expect(screen.getByText('Trip plan')).toBeTruthy();
        expect(mockReplace).toHaveBeenCalledTimes(1);
    });

    it('Undo after leaving the new chat for another screen restores the row without navigating', async () => {
        await mount({}, 'a');
        await deleteTripPlan();
        expect(mockReplace).toHaveBeenCalledTimes(1);
        // No chat is open, but the person went on to Settings.
        await act(async () => openOther(null, 'settings'));
        await fireEvent.press(screen.getByRole('button', { name: 'Undo' }));
        expect(screen.getByText('Trip plan')).toBeTruthy();
        expect(mockReplace).toHaveBeenCalledTimes(1);
    });

    it('deleting a chat that is not open does not navigate', async () => {
        await mount({}, 'b');
        await deleteTripPlan();
        expect(mockReplace).not.toHaveBeenCalled();
    });
});
