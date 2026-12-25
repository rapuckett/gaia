// Copyright(C) 2026 Advanced Micro Devices, Inc. All rights reserved.
// SPDX-License-Identifier: MIT

import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { act, render, screen } from '@testing-library/react-native';
import { useState } from 'react';
import { Platform } from 'react-native';

import type { Session } from '@/api/client.types';
import { createFakeClient } from '@/api/fake';
import ChatRoute from '@/app/chat/[id]';
import { GaiaClientProvider } from '@/data';
import { useDropPcDataOnChange } from '@/features/pairing/pairedPcs';
import { useConnectionStore } from '@/state/connection';
import { useRouteNoticeStore } from '@/state/routeNotice';
import { ThemeProvider } from '@/ui';

import { forgetOpenedChat } from './openedChat';

const mockReplace = jest.fn();
let mockId = 'on-a';
let mockFocused = true;
jest.mock('expo-router', () => {
    const router = { replace: (...args: unknown[]) => mockReplace(...args), push: jest.fn(), navigate: jest.fn() };
    return { router, useRouter: () => router, useIsFocused: () => mockFocused, useLocalSearchParams: () => ({ id: mockId }), useFocusEffect: jest.fn() };
});
jest.mock('react-native-safe-area-context', () => ({
    useSafeAreaInsets: () => ({ top: 0, bottom: 0, left: 0, right: 0 }),
    SafeAreaProvider: ({ children }: { children: unknown }) => children,
}));
jest.mock('@/features/chat/ChatScreen', () => {
    // eslint-disable-next-line @typescript-eslint/no-require-imports
    const { Text } = require('react-native');
    return { ChatScreen: ({ sessionId }: { sessionId: string }) => <Text>{`chat:${sessionId}`}</Text> };
});

const chat = (id: string): Session => ({ id, title: id, created_at: '2026-12-01T00:00:00Z', updated_at: '2026-12-01T00:00:00Z', model: '', system_prompt: null, message_count: 0, document_ids: [] });
const pcs = { a: createFakeClient({ sessions: [chat('on-a')] }), b: createFakeClient({ sessions: [chat('on-b')] }) };

function PcData() {
    useDropPcDataOnChange();
    return null;
}
/** As the root layout: the client follows the PC in use. */
function App({ route = true }: { route?: boolean }) {
    const pc = useConnectionStore((s) => s.connection?.pcId) as 'a' | 'b';
    const [queries] = useState(() => new QueryClient({ defaultOptions: { queries: { retry: false } } }));
    return (
        <QueryClientProvider client={queries}>
            <GaiaClientProvider client={pcs[pc]}>
                <ThemeProvider>
                    <PcData />
                    {route ? <ChatRoute /> : null}
                </ThemeProvider>
            </GaiaClientProvider>
        </QueryClientProvider>
    );
}

const settle = () => act(async () => void (await new Promise((resolve) => setTimeout(resolve, 20))));
const use = async (pc: 'a' | 'b') => {
    await act(async () => useConnectionStore.getState().setConnection({ baseUrl: `https://${pc}.local:4243`, pcId: pc }));
    await settle();
};
const notice = () => useRouteNoticeStore.getState().notice;

(Platform.OS === 'web' ? describe.skip : describe)('a chat page left open while the PC changes', () => {
    beforeEach(async () => {
        mockReplace.mockClear();
        mockId = 'on-a';
        mockFocused = true;
        forgetOpenedChat();
        useRouteNoticeStore.setState({ notice: null });
        await use('a');
    });

    it('is not called missing on the new PC, and is there again on its own', async () => {
        const view = await render(<App />);
        await settle();
        expect(screen.getByText('chat:on-a')).toBeTruthy();
        // Behind the pairing and PCs pages.
        mockFocused = false;
        await view.rerender(<App />);
        await use('b');
        expect(notice()).toBeNull();
        expect(mockReplace).not.toHaveBeenCalled();
        expect(screen.queryByText('chat:on-a')).toBeNull();
        await use('a');
        expect(screen.getByText('chat:on-a')).toBeTruthy();
        expect(notice()).toBeNull();
    });

    it('goes to the new PC\'s home, saying nothing, when the person comes back to it', async () => {
        await render(<App />);
        await settle();
        await use('b');
        expect(mockReplace.mock.calls).toEqual([['/']]);
        expect(notice()).toBeNull();
    });

    it('also when the app was gone in between, as after forgetting the PC in use', async () => {
        const view = await render(<App />);
        await settle();
        await view.rerender(<App route={false} />);
        await use('b');
        await view.rerender(<App />);
        await settle();
        expect(mockReplace.mock.calls).toEqual([['/']]);
        expect(notice()).toBeNull();
    });

    it('opens a chat of the new PC', async () => {
        const view = await render(<App />);
        await settle();
        mockFocused = false;
        await view.rerender(<App />);
        await use('b');
        mockId = 'on-b';
        mockFocused = true;
        await view.rerender(<App />);
        await settle();
        expect(screen.getByText('chat:on-b')).toBeTruthy();
        expect(mockReplace).not.toHaveBeenCalled();
    });

    it('still says so when the chat really is gone, and that word stays with that PC', async () => {
        mockId = 'deleted';
        const view = await render(<App />);
        await settle();
        expect(notice()).toBe('mobileApp.chat.notFound');
        expect(mockReplace.mock.calls).toEqual([['/']]);
        mockFocused = false;
        await view.rerender(<App route={false} />);
        await use('b');
        expect(notice()).toBeNull();
    });

    it('opens a chat first asked of the wrong PC once its own is in use', async () => {
        mockId = 'on-b';
        const view = await render(<App />);
        await settle();
        expect(notice()).toBe('mobileApp.chat.notFound');
        await view.rerender(<App route={false} />);
        mockReplace.mockClear();
        await use('b');
        await view.rerender(<App />);
        await settle();
        expect(screen.getByText('chat:on-b')).toBeTruthy();
        expect(mockReplace).not.toHaveBeenCalled();
    });
});
