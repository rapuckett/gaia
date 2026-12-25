// Copyright(C) 2026 Advanced Micro Devices, Inc. All rights reserved.
// SPDX-License-Identifier: MIT

import AsyncStorage from '@react-native-async-storage/async-storage';
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { act, fireEvent, render, renderHook, screen } from '@testing-library/react-native';
import type { ReactNode } from 'react';
import { AccessibilityInfo, Platform, Text } from 'react-native';
import { SafeAreaProvider } from 'react-native-safe-area-context';

import { GaiaClientProvider } from '@/data/GaiaClientProvider';
import { useDocuments, useSessions, useStartScreen, useSystemStatus } from '@/data/queries';
import { ConnectionBanner } from '@/features/banners/ConnectionBanner';
import { Composer } from '@/features/composer/Composer';
import { NewChatScreen } from '@/features/new-chat';
import { translator } from '@/i18n/useT';
import { useConnectionStore } from '@/state/connection';
import { ScreenBannerProvider, UIProvider } from '@/ui';

import { createFakePairingService } from './fakePairingService';
import { NeedsPcRoute } from './NeedsPcRoute';
import { setPairingService } from './registry';

const mockPush = jest.fn();
jest.mock('expo-router', () => ({
    useIsFocused: () => true,
    useRouter: () => ({ push: mockPush, back: jest.fn(), replace: jest.fn() }),
    useNavigation: () => ({ openDrawer: jest.fn() }),
}));
// The real helper loads the router with a dynamic import, which jest can't run.
jest.mock('@/features/voice/pairRoute', () => ({
    openPairing: async () => mockPush('/pair'),
}));

const describeNative = Platform.OS === 'web' ? describe.skip : describe;
const t = translator('en');

const wrap = ({ children }: { children: ReactNode }) => (
    <SafeAreaProvider initialMetrics={{ frame: { x: 0, y: 0, width: 390, height: 800 }, insets: { top: 0, left: 0, right: 0, bottom: 0 } }}>
        <UIProvider>{children}</UIProvider>
    </SafeAreaProvider>
);

describeNative('screens with no PC', () => {
    beforeEach(async () => {
        mockPush.mockClear();
        await AsyncStorage.clear();
        setPairingService(createFakePairingService());
        useConnectionStore.setState({ connection: null, restored: true, removedFrom: null, forgottenPc: null });
    });

    afterEach(() => {
        setPairingService(null);
        useConnectionStore.setState({ connection: null });
    });

    it('a screen whose content is on the PC shows the pair prompt instead, with no client to query', async () => {
        await render(
            <NeedsPcRoute>
                <Text>chats</Text>
            </NeedsPcRoute>,
            { wrapper: wrap },
        );
        expect(screen.queryByText('chats')).toBeNull();
        expect(screen.getByText(t('mobileApp.noPc.needs'))).toBeTruthy();
        await fireEvent.press(screen.getByText(t('mobileApp.noPc.pair')));
        await act(async () => undefined);
        expect(mockPush).toHaveBeenCalledWith('/pair');
    });

    it("the full pair prompt is titled with the screen's menu name, and a chat has no title", async () => {
        const view = (routeName: string) => (
            <NeedsPcRoute routeName={routeName}>
                <Text>chats</Text>
            </NeedsPcRoute>
        );
        await render(view('(library)'), { wrapper: wrap });
        expect(screen.getByText(t('sidebar.documents'))).toBeTruthy();
        await screen.unmount();
        await render(view('logs'), { wrapper: wrap });
        expect(screen.getByText(t('logs.title'))).toBeTruthy();
        await screen.unmount();
        await render(view('chat/[id]'), { wrapper: wrap });
        expect(screen.queryByText(t('sidebar.documents'))).toBeNull();
        expect(screen.getByText(t('mobileApp.noPc.needs'))).toBeTruthy();
    });

    it('the message box keeps the text and asks to pair instead of sending', async () => {
        const onSend = jest.fn();
        await render(<Composer onSend={onSend} pairFirst />, { wrapper: wrap });
        await fireEvent.changeText(screen.getByTestId('composer-input'), 'hello');
        await fireEvent.press(screen.getByTestId('composer-send'));

        expect(onSend).not.toHaveBeenCalled();
        expect(screen.getByTestId('composer-input').props.value).toBe('hello');
        expect(screen.getByText(t('mobileApp.noPc.send'))).toBeTruthy();
        await fireEvent.press(screen.getByText(t('mobileApp.noPc.pair')));
        await act(async () => undefined);
        expect(mockPush).toHaveBeenCalledWith('/pair');
    });

    it('speaks the pair line on every Send press, not only the first', async () => {
        const original = Platform.OS;
        Platform.OS = 'ios';
        const announce = jest.spyOn(AccessibilityInfo, 'announceForAccessibility').mockImplementation(() => undefined);
        try {
            await render(<Composer onSend={jest.fn()} pairFirst />, { wrapper: wrap });
            await fireEvent.changeText(screen.getByTestId('composer-input'), 'hello');
            const line = t('mobileApp.noPc.send');
            const spoken = () => announce.mock.calls.filter(([text]) => text === line).length;
            const before = spoken();
            await fireEvent.press(screen.getByTestId('composer-send'));
            expect(spoken()).toBe(before + 1);
            await fireEvent.press(screen.getByTestId('composer-send'));
            expect(spoken()).toBe(before + 2);
        } finally {
            announce.mockRestore();
            Platform.OS = original;
        }
    });

    it('asks the PC nothing while none is connected', async () => {
        const queryClient = new QueryClient({ defaultOptions: { queries: { retry: false } } });
        const { result } = await renderHook(() => [useSessions(), useSystemStatus(), useStartScreen(), useDocuments()], {
            wrapper: ({ children }: { children: ReactNode }) => (
                <QueryClientProvider client={queryClient}>
                    <GaiaClientProvider client={null}>{children}</GaiaClientProvider>
                </QueryClientProvider>
            ),
        });
        await act(async () => undefined);
        for (const query of result.current) expect(query.fetchStatus).toBe('idle');
        queryClient.clear();
    });

    it('shows no pair reminder on the start screen', async () => {
        const queryClient = new QueryClient({ defaultOptions: { queries: { retry: false } } });
        await render(
            <QueryClientProvider client={queryClient}>
                <GaiaClientProvider client={null}>
                    <ScreenBannerProvider banner={<ConnectionBanner />}>
                        <NewChatScreen onOpen={() => undefined} onChooseDocuments={() => undefined} />
                    </ScreenBannerProvider>
                </GaiaClientProvider>
            </QueryClientProvider>,
            { wrapper: wrap },
        );
        await act(async () => undefined);
        expect(screen.queryByTestId('banner-no-pc')).toBeNull();
        expect(screen.queryByText(t('mobileApp.noPc.title'))).toBeNull();
        expect(screen.queryByText(t('mobileApp.noPc.body'))).toBeNull();
        queryClient.clear();
    });

    it('typing and sending on the start screen with no PC asks to pair, and leaves nothing pending', async () => {
        const queryClient = new QueryClient({ defaultOptions: { queries: { retry: false } } });
        await render(
            <QueryClientProvider client={queryClient}>
                <GaiaClientProvider client={null}>
                    <NewChatScreen onOpen={() => undefined} onChooseDocuments={() => undefined} />
                </GaiaClientProvider>
            </QueryClientProvider>,
            { wrapper: wrap },
        );
        await fireEvent.changeText(screen.getByTestId('composer-input'), 'hello');
        await fireEvent.press(screen.getByTestId('composer-send'));
        await act(async () => undefined);
        expect(screen.getByTestId('composer-needs-pc')).toBeTruthy();
        expect(screen.getByText(t('mobileApp.noPc.send'))).toBeTruthy();
        expect(screen.getByTestId('composer-input').props.value).toBe('hello');
        expect(screen.queryByTestId('composer-stop')).toBeNull();
        expect(screen.queryByRole('progressbar')).toBeNull();
        await fireEvent.press(screen.getByText(t('mobileApp.noPc.pair')));
        await act(async () => undefined);
        expect(mockPush).toHaveBeenCalledWith('/pair');
        queryClient.clear();
    });
});
