// Copyright(C) 2026 Advanced Micro Devices, Inc. All rights reserved.
// SPDX-License-Identifier: MIT

import { fireEvent, render, screen } from '@testing-library/react-native';
import type { ReactNode } from 'react';
import { Platform, Text, View } from 'react-native';
import { SafeAreaProvider } from 'react-native-safe-area-context';

import { GaiaNetworkError } from '@/api/errors';
import { SetupGate } from '@/features/setup/SetupGate';
import { downloadState, fakeOfflineEngine, READY_FOLDER } from '@/test-support/fakeOfflineEngine';
import { ThemeProvider, useScreenBanner } from '@/ui';

import { useOfflineStore } from './offlineStore';

let mockNative: ReturnType<typeof fakeOfflineEngine>['native'] | null = null;
jest.mock('../../../optional-modules/gaia-offline-engine', () => ({ offlineEngine: () => mockNative }));
const mockPush = jest.fn();
jest.mock('expo-router', () => ({ useRouter: () => ({ push: mockPush }) }));
let mockGate: unknown = null;
jest.mock('@/data', () => ({
    useGaiaClient: () => ({}),
    useSetupGate: () => ({
        gate: mockGate,
        recheck: jest.fn(),
        finish: jest.fn(),
        open: jest.fn(),
    }),
}));
jest.mock('@/features/banners/useBannerPick', () => ({ useBannerPick: () => ({ picked: null, refetch: jest.fn(), status: {} }) }));
jest.mock('@/features/pairing', () => ({ PinMismatchScreen: () => null, usePairAgain: () => ({ state: 'idle', run: jest.fn() }) }));
jest.mock('@/features/setup/SetupScreen', () => ({ SetupScreen: () => null }));
jest.mock('@/features/setup/StartupScreen', () => ({ StartupScreen: () => null }));

const describeNative = Platform.OS === 'web' ? describe.skip : describe;

type Node = ReturnType<typeof screen.getByTestId> | string;
const flat = (node: Node): string => (typeof node === 'string' ? node : node.children.map(flat).join(''));
/** The notice's buttons, in reading order. */
const buttons = () => screen.getAllByRole('button').map(flat);
const INITIAL = useOfflineStore.getState();

/** Stands in for a `Screen`: the gate's notice reaches it through the banner context. */
const Pane = () => (
    <View>
        <Text>App</Text>
        {useScreenBanner()}
    </View>
);

function wrapper({ children }: { children: ReactNode }) {
    return (
        <SafeAreaProvider initialMetrics={{ frame: { x: 0, y: 0, width: 390, height: 800 }, insets: { top: 0, left: 0, right: 0, bottom: 0 } }}>
            <ThemeProvider>{children}</ThemeProvider>
        </SafeAreaProvider>
    );
}

async function showGate({ engine }: { engine: ReturnType<typeof fakeOfflineEngine> | null }) {
    mockNative = engine?.native ?? null;
    useOfflineStore.setState({ ...INITIAL, hydrated: true }, true);
    if (engine) useOfflineStore.getState().followDownloads();
    await render(
        <SetupGate>
            <Pane />
        </SetupGate>,
        { wrapper },
    );
    expect(screen.getByText("Can't reach your PC")).toBeTruthy();
}

describeNative("the can't-reach-your-PC notice", () => {
    beforeEach(() => {
        mockPush.mockClear();
        mockGate = { state: 'unknown', upgradeFailed: false, error: new GaiaNetworkError('http://pc.local:4200', new Error('Network request failed')) };
    });
    afterEach(() => {
        mockNative = null;
    });

    it('stays as it was on a phone where no on-device model fits', async () => {
        await showGate({ engine: fakeOfflineEngine(READY_FOLDER, { physical: 4 * 1024 ** 3, available: 1_000_000_000, download: downloadState('none'), smallDownload: downloadState('none', {}, 'small') }) });
        expect(screen.queryByTestId('offline-unreachable')).toBeNull();
        expect(buttons()).toEqual(['Try again']);
    });

    it('stays as it was in a build without the engine', async () => {
        await showGate({ engine: null });
        expect(screen.queryByTestId('offline-unreachable')).toBeNull();
    });

    it('offers to set up offline chat when the model is not on the phone', async () => {
        await showGate({ engine: fakeOfflineEngine(READY_FOLDER, { download: downloadState('paused', { receivedBytes: 5 }), smallDownload: downloadState('none', {}, 'small') }) });
        expect(screen.getByText("Offline chat isn't ready: the model isn't on this phone yet.")).toBeTruthy();
        expect(buttons()).toEqual(['Try again', 'Set up offline chat']);
        await fireEvent.press(screen.getByText('Set up offline chat'));
        expect(mockPush).toHaveBeenCalledWith('/offline');
    });

    it('offers to chat on this phone once the model is ready, and only on a press', async () => {
        const engine = fakeOfflineEngine(READY_FOLDER, { download: downloadState('ready') });
        await showGate({ engine });
        expect(screen.getByText('You can keep chatting on this phone while your PC is away.')).toBeTruthy();
        expect(buttons()).toEqual(['Try again', 'Chat on this phone']);
        expect(mockPush).not.toHaveBeenCalled();
        expect(engine.native.load).not.toHaveBeenCalled();
        await fireEvent.press(screen.getByText('Chat on this phone'));
        expect(mockPush).toHaveBeenCalledWith('/offline');
    });
});
