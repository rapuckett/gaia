// Copyright(C) 2026 Advanced Micro Devices, Inc. All rights reserved.
// SPDX-License-Identifier: MIT

import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { act, fireEvent, render, screen, waitFor } from '@testing-library/react-native';
import type { ReactNode } from 'react';
import { Dimensions, Platform, StyleSheet } from 'react-native';
import { SafeAreaProvider } from 'react-native-safe-area-context';

import type { StreamEvent } from '@/api/client.types';
import { createFakeClient, harnessIn } from '@/api/fake';
import { GaiaClientProvider } from '@/data';
import { IDLE_TURN, useChatStreamStore, writeTurn } from '@/state/chatStreams';
import { ThemeProvider, useAppearance } from '@/ui';
import { SheetHost } from '@/ui/overlays/SheetHost';

import { APPROVAL_MAX_FRACTION, ChatScreen } from '../ChatScreen';
import { PINNED_MAX_FRACTION, PinnedArea } from './PinnedArea';
import { useResourceChoices } from './resourceChoices';
import { RESOURCE_SCENES, sceneChoices } from './resourceScenes';

let mockKeyboardUp = false;
jest.mock('react-native-keyboard-controller', () => ({
    ...jest.requireActual('react-native-keyboard-controller/jest'),
    useKeyboardState: (select: (s: { isVisible: boolean }) => unknown) => select({ isVisible: mockKeyboardUp }),
}));
jest.mock('expo-constants', () => ({ __esModule: true, default: { expoConfig: { version: 'test' } } }));
jest.mock('expo-clipboard', () => ({ setStringAsync: jest.fn(() => Promise.resolve(true)) }));
jest.mock('@/features/settings/openSettings', () => ({ openSettings: jest.fn() }));
jest.mock('@/features/nav/ScreenHeader', () => ({ ScreenHeader: () => null }));

const describeNative = Platform.OS === 'web' ? describe.skip : describe;
const SCENE = RESOURCE_SCENES.hint!;
const PERMISSION = { type: 'permission_request', confirm_id: 'p1', tool: 'write_file', args: { file_path: '/tmp/a.txt' }, timeout_seconds: 600 } as StreamEvent;

function clientWith(notice: boolean) {
    return createFakeClient({
        sessions: [{ id: 'chat-1', title: 'A chat', created_at: '2026-11-14T00:00:00Z', updated_at: '2026-11-14T00:00:00Z', model: '', system_prompt: null, message_count: 0, document_ids: [] }],
        harness: harnessIn('balanced', { notice }),
        resources: SCENE.usage,
    });
}

function wrapperFor(client: ReturnType<typeof createFakeClient>) {
    const queryClient = new QueryClient({ defaultOptions: { queries: { retry: false }, mutations: { retry: false } } });
    const Wrapper = ({ children }: { children: ReactNode }) => (
        <QueryClientProvider client={queryClient}>
            <GaiaClientProvider client={client}>
                <SafeAreaProvider initialMetrics={{ frame: { x: 0, y: 0, width: 390, height: 800 }, insets: { top: 0, left: 0, right: 0, bottom: 0 } }}>
                    <ThemeProvider>
                        <SheetHost>{children}</SheetHost>
                    </ThemeProvider>
                </SafeAreaProvider>
            </GaiaClientProvider>
        </QueryClientProvider>
    );
    return Wrapper;
}

beforeEach(() => {
    mockKeyboardUp = false;
    useAppearance.setState({ showResources: true });
    useResourceChoices.setState(sceneChoices(SCENE));
    useChatStreamStore.setState({ turns: {}, resolved: {} });
});

describeNative('the pinned area above the chat', () => {
    it('hides the strip and the notices while the keyboard is up, and brings them back when it closes', async () => {
        const wrapper = wrapperFor(clientWith(true));
        const view = await render(<PinnedArea sessionId="chat-1" />, { wrapper });
        expect(await screen.findByTestId('harness-notice')).toBeTruthy();
        expect(screen.getByTestId('resources-close')).toBeTruthy();

        mockKeyboardUp = true;
        await view.rerender(<PinnedArea sessionId="chat-1" />);
        expect(screen.queryByTestId('harness-notice')).toBeNull();
        expect(screen.queryByTestId('resources-close')).toBeNull();

        mockKeyboardUp = false;
        await view.rerender(<PinnedArea sessionId="chat-1" />);
        expect(screen.getByTestId('harness-notice')).toBeTruthy();
        expect(screen.getByTestId('resources-close')).toBeTruthy();
    });

    it('shows only the lighter-mode notice while both are eligible, and the live-stats hint once it is closed', async () => {
        await render(<PinnedArea sessionId="chat-1" />, { wrapper: wrapperFor(clientWith(true)) });
        await screen.findByTestId('harness-notice');
        expect(screen.queryByTestId('resources-hint')).toBeNull();

        await fireEvent.press(screen.getByTestId('harness-notice-keep'));
        await waitFor(() => expect(screen.queryByTestId('harness-notice')).toBeNull());
        expect(await screen.findByTestId('resources-hint')).toBeTruthy();
    });

    it('shows the live-stats hint only when the strip is on', async () => {
        useAppearance.setState({ showResources: false });
        await render(<PinnedArea sessionId="chat-1" />, { wrapper: wrapperFor(clientWith(false)) });
        await waitFor(() => expect(screen.queryByTestId('resources-close')).toBeNull());
        expect(screen.queryByTestId('resources-hint')).toBeNull();
    });

    it('never takes more than a quarter of the window, and scrolls inside that', async () => {
        await render(<PinnedArea sessionId="chat-1" />, { wrapper: wrapperFor(clientWith(true)) });
        const box = await screen.findByTestId('pinned-area');
        const style = StyleSheet.flatten(box.props.style) as { maxHeight: number };
        expect(style.maxHeight).toBe(Math.round(Dimensions.get('window').height * PINNED_MAX_FRACTION));
        expect(PINNED_MAX_FRACTION).toBe(0.25);
        // Over the cap it fades toward what scrolls, with no frame of its own and a gap before the first bubble.
        const scroller = screen.getByTestId('pinned-area-scroll');
        const content = Math.round(Dimensions.get('window').height * PINNED_MAX_FRACTION) + 200;
        expect(screen.queryByTestId('pinned-area-fade')).toBeNull();
        await fireEvent(scroller, 'layout', { nativeEvent: { layout: { width: 300, height: content - 200, x: 0, y: 0 } } });
        await fireEvent(scroller, 'contentSizeChange', 300, content);
        expect(StyleSheet.flatten(box.props.style)).toMatchObject({ marginBottom: 8 });
        expect(StyleSheet.flatten(box.props.style).borderWidth).toBeUndefined();
        expect(screen.getByTestId('pinned-area-fade')).toBeOnTheScreen();
    });

    it('keeps the lighter-mode notice actions in one row of small buttons', async () => {
        await render(<PinnedArea sessionId="chat-1" />, { wrapper: wrapperFor(clientWith(true)) });
        // The buttons share one wrapping row.
        const rowOf = (node: ReturnType<typeof screen.getByTestId>) => {
            let up = node.parent;
            while (up && StyleSheet.flatten(up.props.style)?.flexWrap !== 'wrap') up = up.parent;
            return up;
        };
        const row = rowOf(await screen.findByTestId('harness-notice-use-all'));
        expect(row).toBeTruthy();
        expect(rowOf(screen.getByTestId('harness-notice-keep'))).toBe(row);
        expect(rowOf(screen.getByTestId('harness-notice-settings'))).toBe(row);
        expect(StyleSheet.flatten(row!.props.style)).toMatchObject({ flexDirection: 'row' });
    });

    it('hides the strip and the notices while an approval card waits, and the card is not held to the first cap', async () => {
        writeTurn('chat-1', { ...IDLE_TURN, status: 'streaming', pendingPermission: PERMISSION as typeof IDLE_TURN.pendingPermission });
        const client = clientWith(true);
        client.attachToRun = () => ({ [Symbol.asyncIterator]: () => ({ next: () => new Promise<IteratorResult<StreamEvent>>(() => undefined) }) });
        await render(<ChatScreen sessionId="chat-1" />, { wrapper: wrapperFor(client) });
        expect(await screen.findByTestId('perm-card')).toBeTruthy();
        expect(StyleSheet.flatten(screen.getByTestId('pinned-area', { includeHiddenElements: true }).props.style)).toMatchObject({ display: 'none' });
        expect(screen.queryByTestId('harness-notice')).toBeNull();
        expect(screen.queryByTestId('resources-close')).toBeNull();
        // The composer is rendered whole.
        expect(screen.getByTestId('composer-input')).toBeTruthy();
        expect(screen.getByTestId('composer-controls')).toBeTruthy();
        const windowHeight = Dimensions.get('window').height;
        const cap = (id: string) => (StyleSheet.flatten(screen.getByTestId(id).props.style) as { maxHeight: number }).maxHeight;
        // Before anything is measured the card starts at the first cap; once the transcript is, it may take the transcript's room.
        expect(cap('perm-details-scroll')).toBeLessThanOrEqual(Math.round(windowHeight * APPROVAL_MAX_FRACTION));
        await fireEvent(screen.getByTestId('chat-transcript-area'), 'layout', { nativeEvent: { layout: { x: 0, y: 0, width: 390, height: windowHeight } } });
        expect(cap('perm-details-scroll')).toBeGreaterThan(Math.round(windowHeight * APPROVAL_MAX_FRACTION));
        // Only the card's details scroll; the answers sit below them, outside the scroll region.
        let up = screen.getByTestId('perm-allow').parent;
        while (up && up.props.testID !== 'perm-details-scroll') up = up.parent;
        expect(up).toBeNull();

        await act(async () => writeTurn('chat-1', null));
        expect(StyleSheet.flatten(screen.getByTestId('pinned-area').props.style)).toMatchObject({ display: 'flex' });
        expect(await screen.findByTestId('harness-notice')).toBeTruthy();
    });
});
