// Copyright(C) 2026 Advanced Micro Devices, Inc. All rights reserved.
// SPDX-License-Identifier: MIT

import { act, fireEvent, render, renderHook, screen } from '@testing-library/react-native';
import type { ReactNode } from 'react';
import { AccessibilityInfo, AppState, Platform, Text } from 'react-native';
import { SafeAreaProvider } from 'react-native-safe-area-context';

import { ThemeProvider } from '@/ui';
import { motion } from '@/ui/tokens/generated';

import { SCREEN_READER_HOLD_MS, UndoBar, useUndo } from '.';

const describeNative = Platform.OS === 'web' ? describe.skip : describe;

const wrap = ({ children }: { children: ReactNode }) => (
    <SafeAreaProvider initialMetrics={{ frame: { x: 0, y: 0, width: 375, height: 667 }, insets: { top: 0, left: 0, right: 0, bottom: 0 } }}>
        <ThemeProvider>{children}</ThemeProvider>
    </SafeAreaProvider>
);

const advance = (ms: number) => act(async () => { jest.advanceTimersByTime(ms); });

let appStateHandlers: ((state: string) => void)[] = [];

beforeEach(() => {
    jest.useFakeTimers();
    appStateHandlers = [];
    jest.spyOn(AppState, 'addEventListener').mockImplementation(((type: string, handler: (state: string) => void) => {
        if (type === 'change') appStateHandlers.push(handler);
        return { remove: () => undefined };
    }) as never);
    jest.spyOn(AccessibilityInfo, 'isScreenReaderEnabled').mockResolvedValue(false);
    jest.spyOn(AccessibilityInfo, 'announceForAccessibility').mockImplementation(() => undefined);
});
afterEach(() => {
    jest.useRealTimers();
    jest.restoreAllMocks();
});

describeNative('useUndo', () => {
    it('holds for motion.undoHold, then commits once, and keeps the item hidden meanwhile', async () => {
        const commit = jest.fn().mockResolvedValue(undefined);
        const { result } = await renderHook(() => useUndo<string>({ commit }));
        await act(async () => result.current.defer('a', 'Chat deleted'));
        expect(result.current.hidden).toEqual(['a']);
        await advance(motion.undoHold - 1);
        expect(commit).not.toHaveBeenCalled();
        await advance(1);
        expect(commit).toHaveBeenCalledTimes(1);
        expect(commit).toHaveBeenCalledWith('a');
        expect(result.current.message).toBeNull();
        expect(result.current.hidden).toEqual([]);
    });

    it('Undo sends nothing, gives the item back and tells onUndo what it was', async () => {
        const commit = jest.fn().mockResolvedValue(undefined);
        const onUndo = jest.fn();
        const { result } = await renderHook(() => useUndo<string>({ commit, onUndo }));
        await act(async () => result.current.defer('a', 'Chat deleted'));
        await act(async () => result.current.undo());
        expect(result.current.hidden).toEqual([]);
        expect(onUndo).toHaveBeenCalledWith('a');
        await advance(20_000);
        expect(commit).not.toHaveBeenCalled();
    });

    it('a second defer commits the first at once', async () => {
        const commit = jest.fn().mockResolvedValue(undefined);
        const { result } = await renderHook(() => useUndo<string>({ commit }));
        await act(async () => result.current.defer('a', 'one'));
        await act(async () => result.current.defer('b', 'two'));
        expect(commit).toHaveBeenCalledTimes(1);
        expect(commit).toHaveBeenCalledWith('a');
        expect(result.current.message).toBe('two');
        await advance(motion.undoHold);
        expect(commit).toHaveBeenCalledWith('b');
    });

    it('going to the background or inactive during the hold commits at once', async () => {
        for (const state of ['background', 'inactive']) {
            const commit = jest.fn().mockResolvedValue(undefined);
            appStateHandlers = [];
            const { result, unmount } = await renderHook(() => useUndo<string>({ commit }));
            await act(async () => result.current.defer('a', 'Chat deleted'));
            expect(commit).not.toHaveBeenCalled();
            await act(async () => appStateHandlers.forEach((h) => h(state)));
            expect(commit).toHaveBeenCalledWith('a');
            await unmount();
        }
    });

    it('leaving the screen during the hold commits too', async () => {
        const commit = jest.fn().mockResolvedValue(undefined);
        const { result, unmount } = await renderHook(() => useUndo<string>({ commit }));
        await act(async () => result.current.defer('a', 'Chat deleted'));
        await unmount();
        expect(commit).toHaveBeenCalledWith('a');
    });

    it('a failed commit shows the error, brings the item back, and retry sends it again', async () => {
        const boom = new Error('PC unreachable');
        const commit = jest.fn().mockRejectedValueOnce(boom).mockResolvedValue(undefined);
        const { result } = await renderHook(() => useUndo<string>({ commit }));
        await act(async () => result.current.defer('a', 'Chat deleted'));
        await advance(motion.undoHold);
        expect(result.current.failure).toEqual({ item: 'a', error: boom });
        expect(result.current.hidden).toEqual([]);
        await act(async () => result.current.retry());
        expect(commit).toHaveBeenCalledTimes(2);
        expect(result.current.failure).toBeNull();
        expect(result.current.hidden).toEqual([]);
    });

    it('gives a screen reader user at least 10 s to reach Undo', async () => {
        jest.spyOn(AccessibilityInfo, 'isScreenReaderEnabled').mockResolvedValue(true);
        const commit = jest.fn().mockResolvedValue(undefined);
        const { result } = await renderHook(() => useUndo<string>({ commit }));
        await act(async () => undefined);
        await act(async () => result.current.defer('a', 'Chat deleted'));
        await advance(motion.undoHold + 1000);
        expect(commit).not.toHaveBeenCalled();
        await advance(SCREEN_READER_HOLD_MS);
        expect(commit).toHaveBeenCalledTimes(1);
    });
});

function Harness({ commit }: { commit: (item: string) => Promise<unknown> }) {
    const undo = useUndo<string>({ commit });
    return (
        <>
            <Text testID="go" onPress={() => undo.defer('a', 'Chat deleted')}>go</Text>
            <UndoBar undo={undo} />
        </>
    );
}

describeNative('UndoBar', () => {
    it('shows the message with a real Undo button and announces it', async () => {
        await render(<Harness commit={jest.fn().mockResolvedValue(undefined)} />, { wrapper: wrap });
        expect(screen.queryByText('Chat deleted')).toBeNull();
        await fireEvent.press(screen.getByTestId('go'));
        expect(screen.getByText('Chat deleted')).toBeTruthy();
        expect(screen.getByRole('button', { name: 'Undo' })).toBeTruthy();
        expect(AccessibilityInfo.announceForAccessibility).toHaveBeenCalledWith('Chat deleted');
    });

    it('is a polite live region on Android', async () => {
        const replaced = jest.replaceProperty(Platform, 'OS', 'android');
        try {
            const view = await render(<Harness commit={jest.fn().mockResolvedValue(undefined)} />, { wrapper: wrap });
            expect(JSON.stringify(view.toJSON())).toContain('"accessibilityLiveRegion":"polite"');
        } finally {
            replaced.restore();
        }
    });

    it('Undo removes the bar and sends nothing', async () => {
        const commit = jest.fn().mockResolvedValue(undefined);
        await render(<Harness commit={commit} />, { wrapper: wrap });
        await fireEvent.press(screen.getByTestId('go'));
        await fireEvent.press(screen.getByRole('button', { name: 'Undo' }));
        expect(screen.queryByText('Chat deleted')).toBeNull();
        await advance(20_000);
        expect(commit).not.toHaveBeenCalled();
    });

    it('a failed removal shows a Notice with a Try again button that retries', async () => {
        const commit = jest.fn().mockRejectedValueOnce(new Error('PC unreachable')).mockResolvedValue(undefined);
        await render(<Harness commit={commit} />, { wrapper: wrap });
        await fireEvent.press(screen.getByTestId('go'));
        await advance(motion.undoHold);
        expect(screen.getByText(/Couldn't delete this chat/)).toBeTruthy();
        await fireEvent.press(screen.getByRole('button', { name: 'Try again' }));
        expect(commit).toHaveBeenCalledTimes(2);
    });
});
