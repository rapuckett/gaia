// Copyright(C) 2026 Advanced Micro Devices, Inc. All rights reserved.
// SPDX-License-Identifier: MIT

import { act, fireEvent, render, screen } from '@testing-library/react-native';
import { useState, type ReactNode } from 'react';
import { AccessibilityInfo, AppState, Platform } from 'react-native';
import { SafeAreaProvider } from 'react-native-safe-area-context';

import { ThemeProvider } from '@/ui';
import { motion } from '@/ui/tokens/generated';

import { AttachmentChips } from './AttachmentChips';
import type { HeldMessage } from './composerQueue';
import { QueuedMessages } from './QueuedMessages';
import type { Attachment, Attachments } from './useAttachments';

const describeNative = Platform.OS === 'web' ? describe.skip : describe;

const wrap = ({ children }: { children: ReactNode }) => (
    <SafeAreaProvider initialMetrics={{ frame: { x: 0, y: 0, width: 375, height: 667 }, insets: { top: 0, left: 0, right: 0, bottom: 0 } }}>
        <ThemeProvider>{children}</ThemeProvider>
    </SafeAreaProvider>
);
const advance = (ms: number) => act(async () => { jest.advanceTimersByTime(ms); });

beforeEach(() => {
    jest.useFakeTimers();
    jest.spyOn(AppState, 'addEventListener').mockImplementation((() => ({ remove: () => undefined })) as never);
    jest.spyOn(AccessibilityInfo, 'announceForAccessibility').mockImplementation(() => undefined);
});
afterEach(() => {
    jest.useRealTimers();
    jest.restoreAllMocks();
});

const MESSAGES: HeldMessage[] = [
    { id: 1, text: 'First thing', state: 'queued' },
    { id: 2, text: 'Second thing', state: 'queued' },
    { id: 3, text: 'Third thing', state: 'queued' },
];

function QueueHarness({ sends }: { sends: jest.Mock }) {
    const [items, setItems] = useState(MESSAGES);
    return (
        <QueuedMessages
            items={items}
            replying
            onRemove={(id) => setItems((prev) => prev.filter((m) => m.id !== id))}
            onRestore={(item, index) => setItems((prev) => [...prev.slice(0, index), item, ...prev.slice(index)])}
            onRetry={sends}
        />
    );
}

describeNative('removing a queued message', () => {
    it('shows Removed from the queue with Undo, and sends nothing during or after the hold', async () => {
        const sends = jest.fn();
        await render(<QueueHarness sends={sends} />, { wrapper: wrap });
        await fireEvent.press(screen.getByTestId('queued-remove-2'));
        expect(screen.queryByText('Second thing')).toBeNull();
        expect(screen.getByText('Removed from the queue')).toBeTruthy();
        await advance(motion.undoHold + 1000);
        expect(screen.queryByText('Second thing')).toBeNull();
        expect(sends).not.toHaveBeenCalled();
        expect(screen.queryByText('Removed from the queue')).toBeNull();
    });

    it('Undo puts the message back in its place', async () => {
        await render(<QueueHarness sends={jest.fn()} />, { wrapper: wrap });
        await fireEvent.press(screen.getByTestId('queued-remove-2'));
        await fireEvent.press(screen.getByRole('button', { name: 'Undo' }));
        const order = screen.getAllByText(/thing$/).map((n) => n.props.children);
        expect(order).toEqual(['First thing', 'Second thing', 'Third thing']);
    });
});

const att = (id: string, name: string, status: Attachment['status'] = 'uploaded'): Attachment => ({ id, name, uri: `file:///${name}`, isImage: false, isMedia: false, key: id, status });

function AttachmentHarness({ restored }: { restored: jest.Mock }) {
    const [items, setItems] = useState([att('1', 'a.pdf'), att('2', 'b.pdf'), att('3', 'c.pdf')]);
    const attachments = {
        items,
        similar: [],
        remove: (id: string) => setItems((prev) => prev.filter((a) => a.id !== id)),
        restore: (item: Attachment, index: number) => {
            restored(item, index);
            setItems((prev) => [...prev.slice(0, index), item, ...prev.slice(index)]);
        },
    } as unknown as Attachments;
    return <AttachmentChips attachments={attachments} />;
}

describeNative('removing an attachment', () => {
    it('says Removed {name} with Undo, and Undo restores that file at its place', async () => {
        const restored = jest.fn();
        await render(<AttachmentHarness restored={restored} />, { wrapper: wrap });
        await fireEvent.press(screen.getByLabelText(/^Remove b\.pdf/));
        expect(screen.queryByText('b.pdf')).toBeNull();
        expect(screen.getByText(/Removed .*b\.pdf/)).toBeTruthy();
        await fireEvent.press(screen.getByRole('button', { name: 'Undo' }));
        expect(restored).toHaveBeenCalledTimes(1);
        expect(restored.mock.calls[0]![0]).toMatchObject({ id: '2', name: 'b.pdf' });
        expect(restored.mock.calls[0]![1]).toBe(1);
        expect(screen.getAllByText(/\.pdf$/).map((n) => n.props.children)).toEqual(['a.pdf', 'b.pdf', 'c.pdf']);
    });

    it('lets the removal stand once the hold ends', async () => {
        const restored = jest.fn();
        await render(<AttachmentHarness restored={restored} />, { wrapper: wrap });
        await fireEvent.press(screen.getByLabelText(/^Remove b\.pdf/));
        await advance(motion.undoHold + 1000);
        expect(screen.queryByText('b.pdf')).toBeNull();
        expect(restored).not.toHaveBeenCalled();
    });
});
