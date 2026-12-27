// Copyright(C) 2026 Advanced Micro Devices, Inc. All rights reserved.
// SPDX-License-Identifier: MIT

// A message whose text is cut can be scrolled and closed, and stays while it is read.

import { act, fireEvent, render, screen } from '@testing-library/react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { InToastDock } from '../ToastDock';
import { ToastClose } from '../ToastClose';
import { afterShown } from '../../utils/toastClock';

let tall = true;

beforeEach(() => {
    tall = true;
    vi.useFakeTimers();
    vi.spyOn(HTMLElement.prototype, 'scrollHeight', 'get').mockImplementation(() => (tall ? 300 : 40));
    vi.spyOn(HTMLElement.prototype, 'clientHeight', 'get').mockReturnValue(100);
});
afterEach(() => {
    vi.useRealTimers();
    vi.restoreAllMocks();
});

async function show(onClose = () => {}) {
    const page = render(
        <InToastDock>
            <div className="toast" data-testid="message">
                <span className="toast-text">A long message</span>
                <ToastClose onClose={onClose} />
            </div>
        </InToastDock>,
    );
    // The dock hears of a new message from a MutationObserver.
    await act(async () => { await Promise.resolve(); });
    return { page, message: screen.getByTestId('message'), text: screen.getByText('A long message') };
}

describe('a message with cut text', () => {
    it('is marked, can be reached by keyboard and has a named close button', async () => {
        const closed = vi.fn();
        const { page, message, text } = await show(closed);
        expect(message).toHaveAttribute('data-cut');
        expect(text).toHaveAttribute('tabindex', '0');
        fireEvent.click(screen.getByRole('button', { name: 'Dismiss' }));
        expect(closed).toHaveBeenCalledOnce();
        page.unmount();
    });

    it('does not time out while the pointer or the focus is in it', async () => {
        const { page, message, text } = await show();
        const done = vi.fn();
        const stop = afterShown(() => message, 1000, done);
        for (const [enter, leave] of [[fireEvent.pointerOver, fireEvent.pointerOut], [fireEvent.focusIn, fireEvent.focusOut]]) {
            vi.advanceTimersByTime(400);
            enter(text);
            expect(message).toHaveAttribute('data-held');
            vi.advanceTimersByTime(5000);
            leave(text);
            expect(message).not.toHaveAttribute('data-held');
        }
        expect(done).not.toHaveBeenCalled();
        vi.advanceTimersByTime(200);
        expect(done).toHaveBeenCalledOnce();
        stop();
        page.unmount();
    });

    it('that fits is left as it was', async () => {
        tall = false;
        const { page, message, text } = await show();
        expect(message).not.toHaveAttribute('data-cut');
        expect(text).not.toHaveAttribute('tabindex');
        fireEvent.pointerOver(text);
        expect(message).not.toHaveAttribute('data-held');
        page.unmount();
    });
});
