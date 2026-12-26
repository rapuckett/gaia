// Copyright(C) 2026 Advanced Micro Devices, Inc. All rights reserved.
// SPDX-License-Identifier: MIT

import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { act, fireEvent, render, renderHook, screen } from '@testing-library/react-native';
import { Platform, StyleSheet, Text, type FlatList, type NativeScrollEvent, type NativeSyntheticEvent } from 'react-native';
import * as Reanimated from 'react-native-reanimated';

import type { Message } from '@/api/client.types';
import { createFakeClient } from '@/api/fake';
import { GaiaClientProvider } from '@/data';
import { translator } from '@/i18n/useT';
import { ThemeProvider } from '@/ui';

import { JUMP_MIN_AREA, JUMP_ROW_HEIGHT, JumpButton } from './JumpButton';
import { MessageListView } from './MessageList';
import { FOLLOW_PX, JUMP_PX, useFollowScroll } from './useFollowScroll';

jest.mock('react-native-safe-area-context', () => ({
    useSafeAreaInsets: () => ({ top: 0, bottom: 0, left: 0, right: 0 }),
    SafeAreaProvider: ({ children }: { children: React.ReactNode }) => children,
}));
jest.mock('expo-clipboard', () => ({ setStringAsync: jest.fn() }));
jest.mock('expo-constants', () => ({ __esModule: true, default: { expoConfig: { version: 'test' } } }));

const t = translator('en');
const scrolledTo = (y: number) => ({ nativeEvent: { contentOffset: { x: 0, y } } }) as NativeSyntheticEvent<NativeScrollEvent>;
const hidden = { includeHiddenElements: true };
const describeNative = Platform.OS === 'web' ? describe.skip : describe;

describeNative('when the jump row opens and closes', () => {
    async function hook() {
        const rendered = await renderHook(() => useFollowScroll('a'));
        const scrollToOffset = jest.fn();
        rendered.result.current.listRef.current = { scrollToOffset } as unknown as FlatList<unknown>;
        const at = (y: number) => act(async () => rendered.result.current.onScroll(scrolledTo(y)));
        return { ...rendered, at, scrollToOffset };
    }

    it('opens past one point and closes only back at the newest message', async () => {
        const { result, at } = await hook();
        await at(JUMP_PX);
        expect(result.current.showJump).toBe(false);
        await at(JUMP_PX + 1);
        expect(result.current.showJump).toBe(true);
        for (const y of [JUMP_PX - 1, JUMP_PX - JUMP_ROW_HEIGHT, FOLLOW_PX + 1]) {
            await at(y);
            expect(result.current.showJump).toBe(true);
        }
        await at(FOLLOW_PX);
        expect(result.current.showJump).toBe(false);
        await at(JUMP_PX);
        expect(result.current.showJump).toBe(false);
    });

    it('closes on the tap and stays closed while the list scrolls down', async () => {
        const { result, at, scrollToOffset } = await hook();
        await at(900);
        await act(async () => result.current.jumpToBottom());
        expect(scrollToOffset).toHaveBeenCalledWith({ offset: 0, animated: true });
        expect(result.current.showJump).toBe(false);
        await at(600);
        await at(250);
        expect(result.current.showJump).toBe(false);
        await at(0);
        await at(500);
        expect(result.current.showJump).toBe(true);
    });

    it('opens again when a finger stops the way down', async () => {
        const { result, at } = await hook();
        await at(900);
        await act(async () => result.current.jumpToBottom());
        await at(600);
        await act(async () => result.current.onScrollSettled());
        expect(result.current.showJump).toBe(true);
    });
});

describeNative('the jump row', () => {
    let frame: () => { height: number; opacity: number };

    beforeEach(() => {
        jest.spyOn(Reanimated, 'useAnimatedStyle').mockImplementation(((updater: typeof frame) => {
            frame = updater;
            return updater();
        }) as never);
    });
    afterEach(() => {
        jest.useRealTimers();
        jest.restoreAllMocks();
    });

    const row = (visible: boolean, areaHeight = 400) => (
        <ThemeProvider>
            <JumpButton visible={visible} onPress={jest.fn()} areaHeight={areaHeight} />
        </ThemeProvider>
    );

    it.each([
        ['slides open', false, { height: 0, opacity: 1 }],
        ['fades in at its full height under reduced motion', true, { height: JUMP_ROW_HEIGHT, opacity: 0 }],
    ])('%s', async (_, reduced, first) => {
        jest.spyOn(Reanimated, 'useReducedMotion').mockReturnValue(reduced);
        let started: unknown;
        jest.spyOn(Reanimated, 'useAnimatedStyle').mockImplementation(((updater: typeof frame) => {
            frame = updater;
            started ??= updater();
            return updater();
        }) as never);
        await render(row(true));
        expect(started).toEqual(first);
        expect(frame()).toEqual({ height: JUMP_ROW_HEIGHT, opacity: 1 });
    });

    it('takes no tap and is not read while it closes, and is gone once closed', async () => {
        jest.useFakeTimers();
        const view = await render(row(false));
        expect(screen.queryByTestId('jump-row', hidden)).toBeNull();
        await view.rerender(row(true));
        expect(screen.getByLabelText(t('chat.scrollBottom'))).toBeTruthy();
        await view.rerender(row(false));
        const closing = screen.getByTestId('jump-row', hidden);
        expect(closing.props).toMatchObject({ pointerEvents: 'none', accessibilityElementsHidden: true, importantForAccessibility: 'no-hide-descendants' });
        expect(screen.queryByLabelText(t('chat.scrollBottom'))).toBeNull();
        await act(async () => jest.advanceTimersByTime(1000));
        expect(screen.queryByTestId('jump-row', hidden)).toBeNull();
        expect(screen.queryByTestId('jump-to-bottom', hidden)).toBeNull();
    });

    it('has no row in an area too short to hold it', async () => {
        await render(row(true, JUMP_MIN_AREA - 1));
        expect(screen.queryByTestId('jump-row', hidden)).toBeNull();
    });
});

describeNative('the jump row in the message list', () => {
    const messages: Message[] = [1, 2, 3].map((id) => ({ id, session_id: 's', role: id % 2 ? 'user' : 'assistant', content: `Message ${id}`, created_at: '2026-01-01T00:00:00Z', rag_sources: null }));
    const queryClient = new QueryClient({ defaultOptions: { queries: { retry: false, gcTime: Infinity } } });
    const client = createFakeClient();
    const list = (live?: string) => (
        <QueryClientProvider client={queryClient}>
            <GaiaClientProvider client={client}>
                <ThemeProvider>
                    <MessageListView messages={messages} sessionId="s" live={live ? <Text>{live}</Text> : undefined} />
                </ThemeProvider>
            </GaiaClientProvider>
        </QueryClientProvider>
    );
    afterEach(() => queryClient.clear());

    async function scrolledUp() {
        const view = await render(list('Writing'));
        const transcript = screen.getByTestId('transcript');
        const area = transcript.parent!;
        await fireEvent(area, 'layout', { nativeEvent: { layout: { height: 400 } } });
        await fireEvent.scroll(transcript, scrolledTo(600));
        return { view, area };
    }

    /** The styles from `node` up to the message area. */
    function upTo(node: ReturnType<typeof screen.getByTestId>, area: unknown) {
        const styles: Record<string, unknown>[] = [];
        for (let at = node.parent; at && at !== area; at = at.parent) styles.push(StyleSheet.flatten(at.props.style) ?? {});
        return styles;
    }

    it('leaves the list its size and its place while a reply is being written', async () => {
        const { view } = await scrolledUp();
        const transcript = screen.getByTestId('transcript');
        const before = StyleSheet.flatten(transcript.props.style);
        expect(screen.getByTestId('jump-row', hidden)).toBeTruthy();
        await view.rerender(list('Writing some more, and more'));
        await fireEvent(screen.getByTestId('transcript'), 'contentSizeChange', 300, 2000);
        expect(screen.getByTestId('jump-row', hidden)).toBeTruthy();
        expect(StyleSheet.flatten(screen.getByTestId('transcript').props.style)).toEqual(before);
        // The list's own header counts as a row on the host, so its 0 reads as 1.
        expect(screen.getByTestId('transcript').props.maintainVisibleContentPosition).toEqual({ minIndexForVisible: 1 });
    });

    it('sits inside the message area, so an approval card, the queue and the message box below stay clear of it', async () => {
        const { area } = await scrolledUp();
        const styles = upTo(screen.getByTestId('jump-row', hidden), area);
        expect(styles.some((s) => s.position === 'absolute' && s.bottom === 0 && s.top === 0)).toBe(true);
        expect(styles.every((s) => Number(s.bottom ?? 0) >= 0 && !s.marginBottom && !s.transform)).toBe(true);
    });
});
