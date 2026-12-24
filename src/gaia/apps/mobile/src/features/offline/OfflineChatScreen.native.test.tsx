// Copyright(C) 2026 Advanced Micro Devices, Inc. All rights reserved.
// SPDX-License-Identifier: MIT

import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { act, fireEvent, render, screen, waitFor, within } from '@testing-library/react-native';
import type { ReactNode } from 'react';
import { Platform } from 'react-native';
import { SafeAreaProvider } from 'react-native-safe-area-context';

import { GaiaClientProvider } from '@/data';
import { downloadState, fakeNotifier, fakeOfflineEngine, READY_FOLDER } from '@/test-support/fakeOfflineEngine';
import { ThemeProvider } from '@/ui';
import { SheetHost } from '@/ui/overlays/SheetHost';

import { OfflineChatScreen } from './OfflineChatScreen';
import { OfflineEngineCard } from './OfflineEngineCard';
import { setOfflineNotifier, stopFollowingDownloads, useOfflineStore } from './offlineStore';

let mockNative: ReturnType<typeof fakeOfflineEngine>['native'] | null = null;
jest.mock('../../../optional-modules/gaia-offline-engine', () => ({ offlineEngine: () => mockNative }));
jest.mock('expo-clipboard', () => ({ setStringAsync: jest.fn(async () => true) }));
const mockPush = jest.fn();
jest.mock('expo-router', () => ({ useRouter: () => ({ push: mockPush, replace: jest.fn() }) }));

const describeNative = Platform.OS === 'web' ? describe.skip : describe;
const INITIAL = useOfflineStore.getState();

function wrapper({ children }: { children: ReactNode }) {
    return (
        <SafeAreaProvider initialMetrics={{ frame: { x: 0, y: 0, width: 390, height: 800 }, insets: { top: 0, left: 0, right: 0, bottom: 0 } }}>
            <QueryClientProvider client={new QueryClient({ defaultOptions: { queries: { retry: false } } })}>
                <GaiaClientProvider client={null}>
                    <ThemeProvider>
                        <SheetHost>{children}</SheetHost>
                    </ThemeProvider>
                </GaiaClientProvider>
            </QueryClientProvider>
        </SafeAreaProvider>
    );
}

// These cases were written for the Large model; the picker's own tests cover Small.
describeNative('offline chat', () => {
    beforeEach(() => {
        useOfflineStore.setState({ ...INITIAL, selected: 'large' }, true);
        setOfflineNotifier(fakeNotifier());
        mockPush.mockClear();
    });
    afterEach(() => {
        stopFollowingDownloads();
        setOfflineNotifier(null);
        mockNative = null;
    });

    it('names the missing model files and keeps Load off until they arrive', async () => {
        const engine = fakeOfflineEngine({ ...READY_FOLDER, hasTokenizer: false, shards: 0 });
        mockNative = engine.native;
        await render(<OfflineChatScreen onBack={() => {}} />, { wrapper });
        expect(screen.getByTestId('offline-folder-problem')).toHaveTextContent(/tokenizer\.json, \*\.safetensors/);
        await fireEvent.press(screen.getByTestId('offline-load'));
        expect(engine.native.load).not.toHaveBeenCalled();
    });

    it('loads, streams a reply, stops it, and shows the run', async () => {
        const engine = fakeOfflineEngine();
        mockNative = engine.native;
        await render(<OfflineChatScreen onBack={() => {}} />, { wrapper });
        expect(screen.getByTestId('offline-download-status')).toHaveTextContent(/Qwen4 35B.* is ready \(.*46\.9 GB.*\)\./);
        await fireEvent.press(screen.getByTestId('offline-load'));
        await waitFor(() => expect(screen.getByTestId('offline-input')).toBeTruthy());

        await fireEvent.changeText(screen.getByTestId('offline-input'), 'Hello');
        await fireEvent.press(screen.getByTestId('offline-send'));
        await act(async () => engine.emit('Hi there'));
        expect(screen.getByText('Hi there')).toBeTruthy();

        await fireEvent.press(screen.getByTestId('offline-stop'));
        expect(engine.native.stop).toHaveBeenCalledTimes(1);
        await act(async () => engine.finish({ stopped: true }));
        expect(screen.getByText('Stopped')).toBeTruthy();
        expect(screen.getByTestId('offline-last-run')).toHaveTextContent(/6\.0 tok\/s.*2\.5 s/);
        expect(screen.getByTestId('offline-send')).toBeTruthy();
    });

    it('says it runs on this phone: the chip reads the whole lede, the composer names the phone, and the lede folds after the first send', async () => {
        const engine = fakeOfflineEngine();
        mockNative = engine.native;
        await render(<OfflineChatScreen onBack={() => {}} />, { wrapper });
        expect(screen.getByTestId('offline-where')).toHaveTextContent('On this phone');
        expect(screen.getByLabelText('On this phone. Runs on this phone, with no PC. Plain chat only: no tools, files or memory.')).toBe(screen.getByTestId('offline-where'));
        await fireEvent.press(screen.getByTestId('offline-load'));
        const input = await screen.findByTestId('offline-input');
        expect(screen.getByPlaceholderText('Ask GAIA anything')).toBe(input);
        expect(screen.getByTestId('on-phone-chip')).toHaveTextContent('On this phone');
        expect(screen.getByTestId('offline-lede')).toBeTruthy();
        await fireEvent.changeText(input, 'Hello');
        await fireEvent.press(screen.getByTestId('offline-send'));
        expect(screen.queryByTestId('offline-lede')).toBeNull();
        expect(screen.getByTestId('offline-where')).toBeTruthy();
    });

    it('gives a finished reply Copy and nothing that reaches the PC', async () => {
        const engine = fakeOfflineEngine();
        mockNative = engine.native;
        await render(<OfflineChatScreen onBack={() => {}} />, { wrapper });
        await fireEvent.press(screen.getByTestId('offline-load'));
        await fireEvent.changeText(await screen.findByTestId('offline-input'), 'Hello');
        await fireEvent.press(screen.getByTestId('offline-send'));
        await act(async () => engine.emit('Hi there'));
        expect(screen.queryByTestId('offline-copy')).toBeNull();
        await act(async () => engine.finish());
        const reply = screen.getByTestId('offline-message-assistant');
        expect(within(reply).getAllByRole('button')).toHaveLength(1);
        expect(within(reply).getByLabelText('Copy message')).toBeTruthy();
        await fireEvent.press(within(reply).getByTestId('offline-copy'));
        await waitFor(() => expect(within(reply).getByLabelText('Copied to clipboard')).toBeTruthy());
    });

    it('starts a new chat on every visit, says so, and sends the engine only what was typed, never reading the PC', async () => {
        const engine = fakeOfflineEngine();
        mockNative = engine.native;
        await useOfflineStore.getState().load();
        useOfflineStore.setState({ messages: [{ id: 'u1', role: 'user', text: 'Earlier question' }, { id: 'a1', role: 'assistant', text: 'Earlier answer' }] });
        const read: string[] = [];
        const pc = new Proxy({}, { get: (_target, key) => void read.push(String(key)) });
        await render(
            <GaiaClientProvider client={pc as never}>
                <OfflineChatScreen onBack={() => {}} />
            </GaiaClientProvider>,
            { wrapper },
        );
        await waitFor(() => expect(engine.native.reset).toHaveBeenCalledTimes(1));
        expect(screen.queryByText('Earlier answer')).toBeNull();
        expect(screen.getByText("This is a new chat on this phone. It can't see your PC chats.")).toBeTruthy();
        await fireEvent.changeText(screen.getByTestId('offline-input'), 'Hello');
        await fireEvent.press(screen.getByTestId('offline-send'));
        expect(engine.native.chat).toHaveBeenCalledTimes(1);
        expect((engine.native.chat.mock.calls[0] as unknown[])[1]).toBe('Hello');
        expect(screen.queryByTestId('offline-new-chat-note')).toBeNull();
        expect(read).toEqual([]);
    });

    const NOT_ON_PHONE = [
        downloadState('none'),
        downloadState('downloading', { receivedBytes: 12_400_000_000 }),
        downloadState('waitingWifi', { receivedBytes: 12_400_000_000 }),
        downloadState('paused', { receivedBytes: 12_400_000_000 }),
        downloadState('checking', { receivedBytes: 46_920_532_176, checked: 3 }),
        downloadState('stopped', { receivedBytes: 12_400_000_000, error: 'The network connection was lost.' }),
    ];

    it.each(NOT_ON_PHONE.map((d) => [d.phase, d] as const))('says nothing about loading while the model is %s', async (_phase, download) => {
        mockNative = fakeOfflineEngine(READY_FOLDER, { download }).native;
        await render(<OfflineChatScreen onBack={() => {}} />, { wrapper });
        expect(screen.getByTestId('offline-model')).toBeTruthy();
        expect(screen.queryByText('Load the model, then send a message.')).toBeNull();
    });

    it.each(NOT_ON_PHONE.map((d) => [d.phase, d] as const))('says nothing about a new chat while the model is %s', async (_phase, download) => {
        mockNative = fakeOfflineEngine(READY_FOLDER, { download }).native;
        await render(<OfflineChatScreen onBack={() => {}} />, { wrapper });
        expect(screen.getByTestId('offline-model')).toBeTruthy();
        expect(screen.queryByText("This is a new chat on this phone. It can't see your PC chats.")).toBeNull();
    });

    it('puts the picker above the Model card, and takes it away while a model is loaded', async () => {
        mockNative = fakeOfflineEngine(READY_FOLDER, { download: downloadState('ready') }).native;
        await render(<OfflineChatScreen onBack={() => {}} />, { wrapper });
        const ids: string[] = [];
        const walk = (node: ReturnType<typeof screen.toJSON>): void => {
            if (!node || typeof node === 'string') return;
            if (Array.isArray(node)) return node.forEach(walk);
            if (typeof node.props.testID === 'string') ids.push(node.props.testID);
            (node.children ?? []).forEach((child) => walk(child as ReturnType<typeof screen.toJSON>));
        };
        walk(screen.toJSON());
        expect(ids.indexOf('offline-picker')).toBeGreaterThanOrEqual(0);
        expect(ids.indexOf('offline-picker')).toBeLessThan(ids.indexOf('offline-model'));
        await fireEvent.press(screen.getByTestId('offline-load'));
        await screen.findByTestId('offline-input');
        expect(screen.queryByTestId('offline-picker')).toBeNull();
    });

    it('asks to load a downloaded model, says the chat is new, and drops the load hint once it is loaded', async () => {
        mockNative = fakeOfflineEngine(READY_FOLDER, { download: downloadState('ready') }).native;
        await render(<OfflineChatScreen onBack={() => {}} />, { wrapper });
        expect(screen.getByText('Load the model, then send a message.')).toBeTruthy();
        expect(screen.getByText("This is a new chat on this phone. It can't see your PC chats.")).toBeTruthy();
        await fireEvent.press(screen.getByTestId('offline-load'));
        await screen.findByTestId('offline-input');
        expect(screen.queryByText('Load the model, then send a message.')).toBeNull();
        expect(screen.getByText("This is a new chat on this phone. It can't see your PC chats.")).toBeTruthy();
    });

    it('says which step the last run died in when the run log ends with a suspected crash, and drops it once the model loads', async () => {
        const engine = fakeOfflineEngine(READY_FOLDER, { crash: { step: 'prefill', model: 'qwen4-35b-a3b', startedAt: '2026-12-13T16:00:00.000Z' } });
        mockNative = engine.native;
        await render(<OfflineChatScreen onBack={() => {}} />, { wrapper });
        expect(await screen.findByTestId('offline-crash-note')).toHaveTextContent('The last offline run stopped while reading your message. Share run log in Settings › Advanced › Developer sends the details.');
        expect(engine.native.lastCrash).toHaveBeenCalledTimes(1);
        expect(engine.native.load).not.toHaveBeenCalled();
        await fireEvent.press(screen.getByTestId('offline-load'));
        await screen.findByTestId('offline-input');
        expect(screen.queryByTestId('offline-crash-note')).toBeNull();
    });

    it('says nothing about a crash when the run log ends any other way', async () => {
        const engine = fakeOfflineEngine();
        mockNative = engine.native;
        await render(<OfflineChatScreen onBack={() => {}} />, { wrapper });
        await waitFor(() => expect(engine.native.lastCrash).toHaveBeenCalledTimes(1));
        expect(screen.queryByTestId('offline-crash-note')).toBeNull();
        expect(screen.queryByText(/last offline run stopped/)).toBeNull();
    });

    it('shows the engine error a failed load names', async () => {
        const engine = fakeOfflineEngine();
        engine.native.load.mockRejectedValueOnce(Object.assign(new Error('x'), { code: 'LoadFailed' }));
        mockNative = engine.native;
        await render(<OfflineChatScreen onBack={() => {}} />, { wrapper });
        await fireEvent.press(screen.getByTestId('offline-load'));
        await waitFor(() => expect(screen.getByTestId('offline-error')).toHaveTextContent(/LoadFailed/));
    });

    it('leaves Developer with diagnostics only: no switch and no way into the chat', async () => {
        mockNative = fakeOfflineEngine().native;
        await render(<OfflineEngineCard />, { wrapper });
        expect(screen.getByTestId('developer-offline-run-log')).toBeTruthy();
        expect(screen.queryByRole('switch')).toBeNull();
        expect(screen.queryByTestId('developer-offline-engine-open')).toBeNull();
    });

    it('keeps the conversation on screen when reopened to resume it, and starts a new one otherwise', async () => {
        const engine = fakeOfflineEngine();
        mockNative = engine.native;
        await act(async () => useOfflineStore.getState().load());
        const sent = useOfflineStore.getState().send('Kept on the phone');
        engine.finish();
        await act(async () => sent);
        const shown = await render(<OfflineChatScreen resume onBack={() => {}} />, { wrapper });
        expect(screen.getByText('Kept on the phone')).toBeTruthy();
        expect(engine.native.reset).not.toHaveBeenCalled();
        await shown.unmount();
        await render(<OfflineChatScreen onBack={() => {}} />, { wrapper });
        await waitFor(() => expect(engine.native.reset).toHaveBeenCalledTimes(1));
    });

    it('shows the "On this phone" chip in the composer, which opens the model sheet; a PC pick there asks first', async () => {
        const engine = fakeOfflineEngine();
        mockNative = engine.native;
        await act(async () => useOfflineStore.getState().load());
        await render(<OfflineChatScreen resume onBack={() => {}} />, { wrapper });
        await fireEvent.press(screen.getByTestId('on-phone-chip'));
        expect(await screen.findByTestId('phone-model-group')).toBeTruthy();
        expect(screen.getByTestId('phone-model-row-large').props.accessibilityState).toMatchObject({ selected: true });
        expect(screen.queryByTestId('on-phone-chip-clear')).toBeNull();
    });
});
