// Copyright(C) 2026 Advanced Micro Devices, Inc. All rights reserved.
// SPDX-License-Identifier: MIT

import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { fireEvent, render, screen, within } from '@testing-library/react-native';
import type { ReactNode } from 'react';
import { Platform } from 'react-native';
import { SafeAreaProvider } from 'react-native-safe-area-context';

import { createFakeClient } from '@/api/fake';
import { GaiaClientProvider } from '@/data';
import { useOfflineStore } from '@/features/offline';
import { downloadState, fakeOfflineEngine, READY_FOLDER } from '@/test-support/fakeOfflineEngine';
import { ThemeProvider } from '@/ui';

import { ConnectionBanner } from './ConnectionBanner';

let mockNative: ReturnType<typeof fakeOfflineEngine>['native'] | null = null;
jest.mock('../../../optional-modules/gaia-offline-engine', () => ({ offlineEngine: () => mockNative }));
const mockPush = jest.fn();
jest.mock('expo-router', () => ({ useIsFocused: () => true, useRouter: () => ({ push: mockPush }) }));
const mockRefetch = jest.fn();
// The banner the pick makes when the PC itself stops answering.
jest.mock('./useBannerPick', () => ({
    useBannerPick: () => ({
        picked: { id: 'unreachable', tone: 'danger', title: "Can't reach your PC", message: 'Connect this phone to the same Wi-Fi as your PC.', retry: true },
        refetch: mockRefetch,
        status: {},
    }),
}));

const describeNative = Platform.OS === 'web' ? describe.skip : describe;
const INITIAL = useOfflineStore.getState();

type Node = ReturnType<typeof screen.getByTestId> | string;
const flat = (node: Node): string => (typeof node === 'string' ? node : node.children.map(flat).join(''));

function Wrapper({ children }: { children: ReactNode }) {
    return (
        <QueryClientProvider client={new QueryClient()}>
            <GaiaClientProvider client={createFakeClient({})}>
                <SafeAreaProvider initialMetrics={{ frame: { x: 0, y: 0, width: 390, height: 800 }, insets: { top: 0, left: 0, right: 0, bottom: 0 } }}>
                    <ThemeProvider>{children}</ThemeProvider>
                </SafeAreaProvider>
            </GaiaClientProvider>
        </QueryClientProvider>
    );
}

describeNative("the connection banner's can't-reach-your-PC notice with offline chat", () => {
    afterEach(() => {
        mockNative = null;
    });

    it('keeps its one button on a phone where no on-device model fits', async () => {
        mockNative = fakeOfflineEngine(READY_FOLDER, { physical: 4 * 1024 ** 3, available: 1_000_000_000, download: downloadState('none'), smallDownload: downloadState('none', {}, 'small') }).native;
        useOfflineStore.setState({ ...INITIAL, hydrated: true }, true);
        useOfflineStore.getState().followDownloads();
        await render(<ConnectionBanner />, { wrapper: Wrapper });
        expect(within(screen.getByTestId('banner-unreachable')).getAllByRole('button').map(flat)).toEqual(['Check again']);
    });

    it.each([
        ['not on the phone', downloadState('paused', { receivedBytes: 5 }), 'Set up offline chat'],
        ['ready', downloadState('ready'), 'Chat on this phone'],
    ])('puts its own retry first, then the offline button, when the model is %s', async (_name, download, offline) => {
        // Neither model is on the phone unless a case says so.
        mockNative = fakeOfflineEngine(READY_FOLDER, { download, smallDownload: downloadState('none', {}, 'small') }).native;
        useOfflineStore.setState({ ...INITIAL, hydrated: true }, true);
        await render(<ConnectionBanner />, { wrapper: Wrapper });
        expect(within(screen.getByTestId('banner-unreachable')).getAllByRole('button').map(flat)).toEqual(['Check again', offline]);
        await fireEvent.press(screen.getByText('Check again'));
        expect(mockRefetch).toHaveBeenCalled();
    });
});
