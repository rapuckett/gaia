// Copyright(C) 2026 Advanced Micro Devices, Inc. All rights reserved.
// SPDX-License-Identifier: MIT

import { fireEvent, render, screen, within } from '@testing-library/react-native';
import { useState } from 'react';
import type { ReactNode } from 'react';
import { Platform, ScrollView, StyleSheet } from 'react-native';
import { SafeAreaProvider } from 'react-native-safe-area-context';

import { GaiaConsentDeclinedError } from '@/api/errors';
import { translator } from '@/i18n/useT';
import { useLocaleStore } from '@/state/locale';
import { ThemeProvider } from '@/ui';

import { failureOf, type HeldMessage } from './composerQueue';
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

    it('a message whose cloud provider was declined is a neutral card with one line, and a failed one stays red', async () => {
        const declined: HeldMessage = { id: 3, text: 'Summarize the notes', state: 'failed', ...failureOf(new GaiaConsentDeclinedError('chat')) };
        await render(<QueuedMessages items={[declined, items[0]!, items[1]!]} replying={false} onRemove={jest.fn()} onRetry={jest.fn()} />, { wrapper: wrap });
        const border = (id: number) => StyleSheet.flatten(screen.getByTestId(`queued-${id}`).props.style).borderColor;
        expect(border(3)).toBe(border(1));
        expect(border(2)).not.toBe(border(1));
        expect(screen.getByTestId('queued-status-3')).toHaveTextContent(t('mobileApp.cloudConsent.jobStopped'));
        expect(screen.queryByTestId('queued-reason-3')).toBeNull();
        expect(within(screen.getByTestId('queued-3')).queryByText(t('queue.notSentBare'))).toBeNull();
        expect(screen.getByText('Summarize the notes').props.numberOfLines).toBe(2);
        expect(screen.getByTestId('queued-retry-3')).toBeTruthy();
    });

    it('says once, under the last card, that waiting messages go out when GAIA is ready', async () => {
        const waiting: HeldMessage[] = [items[0]!, { id: 3, text: 'And the calendar', state: 'queued' }];
        const list = (starting: boolean) => <QueuedMessages items={waiting} replying={false} starting={starting} onRemove={jest.fn()} onEdit={jest.fn()} onRetry={jest.fn()} />;
        await render(list(true), { wrapper: wrap });
        expect(screen.getAllByText(t('queue.starting'))).toHaveLength(1);
        for (const id of [1, 3]) expect(within(screen.getByTestId(`queued-${id}`)).queryByText(t('queue.starting'))).toBeNull();
        await screen.rerender(list(false));
        expect(screen.queryByTestId('queued-waiting')).toBeNull();
        expect(screen.getByTestId('queued-status-3')).toHaveTextContent(t('queue.next'));
    });

    it('has Edit and Remove on the row of the text, each a full target', async () => {
        await render(<QueuedMessages items={items} replying={false} starting onRemove={jest.fn()} onEdit={jest.fn()} onRetry={jest.fn()} />, { wrapper: wrap });
        const row = within(screen.getByTestId('queued-title-1'));
        expect(row.getByText('Also check the budget sheet')).toBeTruthy();
        for (const id of ['queued-edit-1', 'queued-remove-1']) {
            const { minWidth, minHeight } = StyleSheet.flatten(row.getByTestId(id).parent!.props.style);
            expect(Math.min(minWidth, minHeight)).toBeGreaterThanOrEqual(44);
        }
        expect(screen.queryByTestId('queued-actions-1')).toBeNull();
    });

    it.each([['en', 'Compare the budgets', 'ltr'], ['ar', 'Compare the budgets', 'ltr'], ['ar', '\u0642\u0627\u0631\u0646', 'rtl']])('in %s "%s" keeps its own direction, so its end is what is cut', async (locale, text, dir) => {
        const before = useLocaleStore.getState().locale;
        useLocaleStore.setState({ locale });
        await render(<QueuedMessages items={[{ id: 1, text, state: 'failed' }]} replying={false} onRemove={jest.fn()} onRetry={jest.fn()} />, { wrapper: wrap });
        expect(StyleSheet.flatten(screen.getByText(text).props.style)).toMatchObject({ writingDirection: dir });
        await screen.unmount();
        useLocaleStore.setState({ locale: before });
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
