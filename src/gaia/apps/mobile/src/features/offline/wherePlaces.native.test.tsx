// Copyright(C) 2026 Advanced Micro Devices, Inc. All rights reserved.
// SPDX-License-Identifier: MIT

import { fireEvent, render, screen } from '@testing-library/react-native';
import type { ReactNode } from 'react';
import { Platform } from 'react-native';
import { SafeAreaProvider } from 'react-native-safe-area-context';

import { downloadState, fakeNotifier, fakeOfflineEngine, READY_FOLDER } from '@/test-support/fakeOfflineEngine';
import { ThemeProvider } from '@/ui';
import { SheetHost } from '@/ui/overlays/SheetHost';

import { setOfflineNotifier, stopFollowingDownloads, useOfflineStore } from './offlineStore';
import { PhoneChatRow } from './PhoneChatRow';
import { PhoneRunModeCard } from './PhoneRunModeCard';

let mockNative: ReturnType<typeof fakeOfflineEngine>['native'] | null = null;
jest.mock('../../../optional-modules/gaia-offline-engine', () => ({ offlineEngine: () => mockNative }));

const describeNative = Platform.OS === 'web' ? describe.skip : describe;
const INITIAL = useOfflineStore.getState();

function wrapper({ children }: { children: ReactNode }) {
    return (
        <SafeAreaProvider initialMetrics={{ frame: { x: 0, y: 0, width: 390, height: 800 }, insets: { top: 0, left: 0, right: 0, bottom: 0 } }}>
            <ThemeProvider>
                <SheetHost>{children}</SheetHost>
            </ThemeProvider>
        </SafeAreaProvider>
    );
}

describeNative('where an on-device chat shows', () => {
    beforeEach(() => {
        useOfflineStore.setState(INITIAL, true);
        setOfflineNotifier(fakeNotifier());
    });
    afterEach(() => {
        stopFollowingDownloads();
        setOfflineNotifier(null);
        mockNative = null;
    });

    it('gives the chat on this phone a drawer row with a phone icon and "On this phone", which reopens it', async () => {
        mockNative = fakeOfflineEngine().native;
        useOfflineStore.setState({ messages: [{ id: 'u', role: 'user', text: 'Pack list   for\\nthe trip' }] });
        const onOpen = jest.fn();
        await render(<PhoneChatRow onOpen={onOpen} />, { wrapper });
        const row = screen.getByTestId('drawer-phone-chat');
        expect(row).toHaveTextContent(/On this phone/);
        await fireEvent.press(row);
        expect(onOpen).toHaveBeenCalled();
    });

    it('has no drawer row with no conversation, or in a build without the engine', async () => {
        mockNative = fakeOfflineEngine().native;
        await render(<PhoneChatRow onOpen={jest.fn()} />, { wrapper });
        expect(screen.queryByTestId('drawer-phone-chat')).toBeNull();
        mockNative = null;
        useOfflineStore.setState({ messages: [{ id: 'u', role: 'user', text: 'Hello' }] });
        await render(<PhoneChatRow onOpen={jest.fn()} />, { wrapper });
        expect(screen.queryByTestId('drawer-phone-chat')).toBeNull();
    });

    it('puts the phone models in Settings › Run mode, tagged Early, with downloads but no Load', async () => {
        mockNative = fakeOfflineEngine(READY_FOLDER, { download: downloadState('ready') }).native;
        useOfflineStore.setState({ selected: 'large' });
        await render(<PhoneRunModeCard />, { wrapper });
        expect(screen.getByTestId('run-mode-card-phone')).toHaveTextContent(/On this phone/);
        expect(screen.getByLabelText('Early: still being tested on phones')).toBeTruthy();
        expect(screen.getByTestId('offline-picker')).toBeTruthy();
        expect(screen.getByTestId('offline-model-delete')).toBeTruthy();
        expect(screen.queryByTestId('offline-load')).toBeNull();
    });
});
