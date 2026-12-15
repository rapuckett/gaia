// Copyright(C) 2026 Advanced Micro Devices, Inc. All rights reserved.
// SPDX-License-Identifier: MIT

import { fireEvent, render, screen, waitFor } from '@testing-library/react-native';
import type { ReactNode } from 'react';
import { Platform } from 'react-native';
import { SafeAreaProvider } from 'react-native-safe-area-context';

import { downloadState, fakeNotifier, fakeOfflineEngine, READY_FOLDER } from '@/test-support/fakeOfflineEngine';
import { Button, ThemeProvider } from '@/ui';
import { SheetHost } from '@/ui/overlays/SheetHost';

import { setOfflineNotifier, stopFollowingDownloads, useOfflineStore } from './offlineStore';
import { OFFLINE_RESUME, useNextChatPlace, usePlaceSwitch } from './placeSwitch';
import { setSmallModelOfferedForTests } from './modelFiles';

let mockNative: ReturnType<typeof fakeOfflineEngine>['native'] | null = null;
jest.mock('../../../optional-modules/gaia-offline-engine', () => ({ offlineEngine: () => mockNative }));
const mockPush = jest.fn();
const mockReplace = jest.fn();
jest.mock('expo-router', () => ({ useRouter: () => ({ push: mockPush, replace: mockReplace }) }));

const describeNative = Platform.OS === 'web' ? describe.skip : describe;
// These cover the Small model as offered; the flag-off tests turn it back off.
const INITIAL = { ...useOfflineStore.getState(), selected: 'small' as const };
beforeEach(() => setSmallModelOfferedForTests(true));
afterEach(() => setSmallModelOfferedForTests());
const ISOLATES = /[⁦-⁩]/g;

function wrapper({ children }: { children: ReactNode }) {
    return (
        <SafeAreaProvider initialMetrics={{ frame: { x: 0, y: 0, width: 390, height: 800 }, insets: { top: 0, left: 0, right: 0, bottom: 0 } }}>
            <ThemeProvider>
                <SheetHost>{children}</SheetHost>
            </ThemeProvider>
        </SafeAreaProvider>
    );
}

function Harness({ go }: { go: () => void }) {
    const cross = usePlaceSwitch();
    return (
        <>
            <Button label="to phone" onPress={() => void cross.toPhone('small')} />
            <Button label="to pc" onPress={() => void cross.toPc(go)} />
            <Button label="switch to large" onPress={() => void cross.switchModel('large')} />
            {cross.sheet}
        </>
    );
}

describeNative('crossing between your PC and this phone', () => {
    beforeEach(() => {
        useOfflineStore.setState(INITIAL, true);
        useNextChatPlace.getState().clear();
        setOfflineNotifier(fakeNotifier());
        mockPush.mockClear();
        mockReplace.mockClear();
    });
    afterEach(() => {
        stopFollowingDownloads();
        setOfflineNotifier(null);
        mockNative = null;
    });

    it('asks before starting a chat on this phone, and Cancel leaves everything where it was', async () => {
        const engine = fakeOfflineEngine(READY_FOLDER, { smallDownload: downloadState('ready', {}, 'small') });
        mockNative = engine.native;
        await render(<Harness go={jest.fn()} />, { wrapper });
        await fireEvent.press(screen.getByText('to phone'));
        expect(await screen.findByText('Start a chat on this phone?')).toBeTruthy();
        expect(screen.getByText(/runs here without your PC/).props.children.replace(ISOLATES, '')).toBe('Qwen3.5 2B runs here without your PC. This chat stays on your PC; the new one starts empty.');
        await fireEvent.press(screen.getByTestId('confirm-cancel'));
        await waitFor(() => expect(screen.queryByTestId('confirm-ok')).toBeNull());
        expect(mockPush).not.toHaveBeenCalled();
        expect(engine.native.load).not.toHaveBeenCalled();
    });

    it('on Start on this phone, opens a new, empty chat on the phone with that model and no PC message in it', async () => {
        const engine = fakeOfflineEngine(READY_FOLDER, { smallDownload: downloadState('ready', {}, 'small') });
        mockNative = engine.native;
        useOfflineStore.setState({ messages: [{ id: 'old', role: 'user', text: 'left from before' }] });
        await render(<Harness go={jest.fn()} />, { wrapper });
        await fireEvent.press(screen.getByText('to phone'));
        await fireEvent.press(await screen.findByText('Start on this phone'));
        expect(mockPush).toHaveBeenCalledWith(OFFLINE_RESUME);
        await waitFor(() => expect(useOfflineStore.getState().phase).toBe('ready'));
        expect(engine.native.load).toHaveBeenCalledWith(expect.objectContaining({ model: 'qwen3.5-2b-q4' }));
        expect(engine.native.chat).not.toHaveBeenCalled();
        expect(useOfflineStore.getState().messages).toEqual([]);
    });

    it('asks before going back to the PC, then makes the PC choice and opens New chat there', async () => {
        mockNative = fakeOfflineEngine().native;
        const go = jest.fn();
        await render(<Harness go={go} />, { wrapper });
        await fireEvent.press(screen.getByText('to pc'));
        expect(await screen.findByText('Continue on your PC?')).toBeTruthy();
        expect(screen.getByText('This chat stays on this phone; the new one starts on your PC.')).toBeTruthy();
        await fireEvent.press(screen.getByTestId('confirm-cancel'));
        await waitFor(() => expect(screen.queryByTestId('confirm-ok')).toBeNull());
        expect(go).not.toHaveBeenCalled();
        expect(mockReplace).not.toHaveBeenCalled();

        await fireEvent.press(screen.getByText('to pc'));
        await fireEvent.press(await screen.findByText('Start on your PC'));
        expect(go).toHaveBeenCalledTimes(1);
        expect(mockReplace).toHaveBeenCalledWith('/new');
        expect(useNextChatPlace.getState()).toMatchObject({ phone: null, chosen: true });
    });

    it('asks before switching models on the phone mid-chat: Cancel keeps the chat, Switch and start over clears it', async () => {
        const engine = fakeOfflineEngine(READY_FOLDER, { smallDownload: downloadState('ready', {}, 'small'), download: downloadState('ready') });
        mockNative = engine.native;
        useOfflineStore.setState({ selected: 'small' });
        await useOfflineStore.getState().load(undefined, 'small');
        useOfflineStore.setState({ messages: [{ id: 'u', role: 'user', text: 'Keep me' }] });
        await render(<Harness go={jest.fn()} />, { wrapper });
        await fireEvent.press(screen.getByText('switch to large'));
        expect(await screen.findByText('Switch to \u2066Qwen4 35B\u2069?')).toBeTruthy();
        expect(screen.getByText('The model on this phone holds one chat at a time, so this chat will be cleared and a new one starts.')).toBeTruthy();
        await fireEvent.press(screen.getByTestId('confirm-cancel'));
        await waitFor(() => expect(screen.queryByTestId('confirm-ok')).toBeNull());
        expect(useOfflineStore.getState()).toMatchObject({ loaded: 'small', messages: [{ text: 'Keep me' }] });

        await fireEvent.press(screen.getByText('switch to large'));
        await fireEvent.press(await screen.findByText('Switch and start over'));
        await waitFor(() => expect(useOfflineStore.getState().loaded).toBe('large'));
        expect(useOfflineStore.getState().messages).toEqual([]);
    });

    it('switches models without asking when the chat is still empty', async () => {
        const engine = fakeOfflineEngine(READY_FOLDER, { smallDownload: downloadState('ready', {}, 'small'), download: downloadState('ready') });
        mockNative = engine.native;
        await useOfflineStore.getState().load(undefined, 'small');
        await render(<Harness go={jest.fn()} />, { wrapper });
        await fireEvent.press(screen.getByText('switch to large'));
        await waitFor(() => expect(useOfflineStore.getState().loaded).toBe('large'));
        expect(screen.queryByTestId('confirm-ok')).toBeNull();
    });
});
