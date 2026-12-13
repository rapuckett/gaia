// Copyright(C) 2026 Advanced Micro Devices, Inc. All rights reserved.
// SPDX-License-Identifier: MIT

import { fireEvent, render, screen, waitFor } from '@testing-library/react-native';
import * as Sharing from 'expo-sharing';
import type { ReactNode } from 'react';
import { Platform } from 'react-native';
import { SafeAreaProvider } from 'react-native-safe-area-context';

import { fakeOfflineEngine, READY_FOLDER } from '@/test-support/fakeOfflineEngine';
import { ThemeProvider } from '@/ui';

import { OfflineEngineCard } from './OfflineEngineCard';
import { useOfflineStore } from './offlineStore';

let mockNative: ReturnType<typeof fakeOfflineEngine>['native'] | null = null;
jest.mock('../../../optional-modules/gaia-offline-engine', () => ({ offlineEngine: () => mockNative }));
jest.mock('expo-router', () => ({ useRouter: () => ({ push: jest.fn() }) }));
jest.mock('expo-sharing', () => ({ shareAsync: jest.fn(async () => undefined), isAvailableAsync: jest.fn(async () => true) }));

const describeNative = Platform.OS === 'web' ? describe.skip : describe;
const INITIAL = useOfflineStore.getState();
const LOG_URL = 'file:///var/mobile/Containers/Data/Application/APP/Library/Application%20Support/GaiaOfflineEngine/runs.jsonl';

function wrapper({ children }: { children: ReactNode }) {
    return (
        <SafeAreaProvider initialMetrics={{ frame: { x: 0, y: 0, width: 390, height: 800 }, insets: { top: 0, left: 0, right: 0, bottom: 0 } }}>
            <ThemeProvider>{children}</ThemeProvider>
        </SafeAreaProvider>
    );
}

describeNative('the run log share on the developer card', () => {
    beforeEach(() => {
        useOfflineStore.setState(INITIAL, true);
        (Sharing.shareAsync as jest.Mock).mockClear();
    });
    afterEach(() => {
        mockNative = null;
    });

    it('keeps Share run log off, with the reason, before any run wrote the log', async () => {
        mockNative = fakeOfflineEngine(READY_FOLDER, { runLog: null }).native;
        await render(<OfflineEngineCard />, { wrapper });
        await waitFor(() => expect(useOfflineStore.getState().hydrated).toBe(true));
        const button = screen.getByTestId('developer-offline-run-log');
        expect(button).toBeDisabled();
        expect(screen.getByTestId('developer-offline-run-log-note')).toHaveTextContent('No run log yet: it starts with the first offline reply.');
        expect(screen.getByLabelText('Share run log. No run log yet: it starts with the first offline reply.')).toBeTruthy();
        await fireEvent.press(button);
        expect(Sharing.shareAsync).not.toHaveBeenCalled();
    });

    it("opens the share sheet with runs.jsonl's file URL once it exists", async () => {
        mockNative = fakeOfflineEngine(READY_FOLDER, { runLog: LOG_URL }).native;
        await render(<OfflineEngineCard />, { wrapper });
        await waitFor(() => expect(useOfflineStore.getState().hydrated).toBe(true));
        expect(screen.queryByTestId('developer-offline-run-log-note')).toBeNull();
        await fireEvent.press(screen.getByTestId('developer-offline-run-log'));
        await waitFor(() => expect(Sharing.shareAsync).toHaveBeenCalledWith(LOG_URL, undefined));
    });
});
