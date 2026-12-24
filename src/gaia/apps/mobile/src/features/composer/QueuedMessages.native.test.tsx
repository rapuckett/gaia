// Copyright(C) 2026 Advanced Micro Devices, Inc. All rights reserved.
// SPDX-License-Identifier: MIT

import { fireEvent, render, screen, within } from '@testing-library/react-native';
import { useState } from 'react';
import type { ReactNode } from 'react';
import { Platform, ScrollView, StyleSheet } from 'react-native';
import { SafeAreaProvider } from 'react-native-safe-area-context';

import { translator } from '@/i18n/useT';
import { ThemeProvider } from '@/ui';

import type { HeldMessage } from './composerQueue';
import { QueuedMessages } from './QueuedMessages';

const describeNative = Platform.OS === 'web' ? describe.skip : describe;
const t = translator('en');

const wrap = ({ children }: { children: ReactNode }) => (
    <SafeAreaProvider initialMetrics={{ frame: { x: 0, y: 0, width: 375, height: 667 }, insets: { top: 0, left: 0, right: 0, bottom: 0 } }}>
        <ThemeProvider>{children}</ThemeProvider>
    </SafeAreaProvider>
);

const items: HeldMessage[] = [
    { id: 1, text: 'Also check the budget sheet', state: 'queued' },
    { id: 2, text: 'Then email me the summary', state: 'failed', error: 'Network request failed' },
];

describeNative('queued message cards', () => {
    it('puts the actions in a row under the message text and the status below them at full width', async () => {
        await render(<QueuedMessages items={items} replying onRemove={jest.fn()} onRetry={jest.fn()} onSteer={jest.fn()} />, { wrapper: wrap });
        const queued = within(screen.getByTestId('queued-actions-1'));
        expect(queued.queryByText(t('queue.queued'))).toBeNull();
        expect(screen.getByTestId('queued-status-1')).toHaveTextContent(t('queue.queued'));
        expect(queued.getByTestId('queued-steer-1')).toBeTruthy();
        const failed = within(screen.getByTestId('queued-actions-2'));
        expect(screen.getByTestId('queued-status-2')).toHaveTextContent(t('queue.notSentBare'));
        expect(failed.getByTestId('queued-retry-2')).toBeTruthy();
        expect(within(screen.getByTestId('queued-2')).getByText('Network request failed')).toBeTruthy();
    });

    it('says a waiting message goes out when GAIA is ready, with Edit and Remove', async () => {
        await render(<QueuedMessages items={items.slice(0, 1)} replying={false} starting onRemove={jest.fn()} onEdit={jest.fn()} onRetry={jest.fn()} />, { wrapper: wrap });
        expect(screen.getByTestId('queued-status-1')).toHaveTextContent(t('queue.starting'));
        expect(screen.getByTestId('queued-edit-1')).toBeTruthy();
        expect(screen.getByTestId('queued-remove-1')).toBeTruthy();
    });

    it('a removed card leaves the list at once, so it exits through its animated row, and Undo brings it back', async () => {
        function Harness() {
            const [held, setHeld] = useState<HeldMessage[]>(items);
            return (
                <QueuedMessages
                    items={held}
                    replying
                    onRemove={(id) => setHeld((h) => h.filter((m) => m.id !== id))}
                    onRestore={(item, index) => setHeld((h) => [...h.slice(0, index), item, ...h.slice(index)])}
                    onRetry={jest.fn()}
                />
            );
        }
        await render(<Harness />, { wrapper: wrap });
        await fireEvent.press(screen.getByTestId('queued-remove-1'));
        expect(screen.queryByTestId('queued-1')).toBeNull();
        expect(screen.getByTestId('queued-2')).toBeTruthy();
        await fireEvent.press(screen.getByTestId('queued-undo-bar-undo'));
        expect(screen.getByTestId('queued-1')).toBeTruthy();
        expect(screen.getAllByTestId(/^queued-\d+$/).map((n) => n.props.testID)).toEqual(['queued-1', 'queued-2']);
    });

    it('a queued or failed card has Edit beside Remove, and Edit hands the message back', async () => {
        const onEdit = jest.fn();
        await render(<QueuedMessages items={items} replying onRemove={jest.fn()} onEdit={onEdit} onRetry={jest.fn()} />, { wrapper: wrap });
        expect(screen.getByTestId('queued-remove-1')).toBeTruthy();
        expect(screen.getByTestId('queued-remove-2')).toBeTruthy();
        await fireEvent.press(screen.getByTestId('queued-edit-1'));
        expect(onEdit).toHaveBeenCalledWith(1);
        await fireEvent.press(screen.getByTestId('queued-edit-2'));
        expect(onEdit).toHaveBeenCalledWith(2);
    });

    it('gives way to the message box: it shrinks, scrolls inside itself and shows the newest', async () => {
        const toEnd = jest.spyOn(ScrollView.prototype, 'scrollTo').mockImplementation(() => undefined);
        await render(<QueuedMessages items={items} replying={false} maxHeight={112} onRemove={jest.fn()} onEdit={jest.fn()} onRetry={jest.fn()} />, { wrapper: wrap });
        expect(StyleSheet.flatten(screen.getByTestId('queued-list').props.style)).toMatchObject({ flexShrink: 1, minHeight: 0, maxHeight: 112 });
        const scroller = screen.getByTestId('queued-list-scroll');
        const card = (height: number) => fireEvent(screen.getByTestId('queued-2'), 'layout', { nativeEvent: { layout: { x: 0, y: 0, width: 375, height } } });
        await card(80);
        expect(scroller.props.keyboardShouldPersistTaps).toBe('handled');
        await fireEvent(scroller, 'contentSizeChange', 375, 220);
        await fireEvent(scroller, 'layout', { nativeEvent: { layout: { x: 0, y: 0, width: 375, height: 112 } } });
        expect(toEnd).toHaveBeenLastCalledWith({ y: 108, animated: false });
        toEnd.mockClear();
        await fireEvent(scroller, 'layout', { nativeEvent: { layout: { x: 0, y: 0, width: 375, height: 90 } } });
        expect(toEnd).toHaveBeenLastCalledWith({ y: 124, animated: false });
        // Taller than the room: its text and Remove come first, Edit is a scroll away.
        await card(140);
        expect(toEnd).toHaveBeenLastCalledWith({ y: 64, animated: false });
        toEnd.mockRestore();
    });

    it('offers no Edit where the caller gives none', async () => {
        await render(<QueuedMessages items={items} replying onRemove={jest.fn()} onRetry={jest.fn()} />, { wrapper: wrap });
        expect(screen.queryByTestId('queued-edit-1')).toBeNull();
    });
});
