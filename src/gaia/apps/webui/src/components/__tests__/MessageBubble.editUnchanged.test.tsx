// Copyright(C) 2026 Advanced Micro Devices, Inc. All rights reserved.
// SPDX-License-Identifier: MIT

/** Save on an unchanged edit stays tappable and says what to do, instead of doing nothing. */

import { act, fireEvent, render, screen } from '@testing-library/react';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { MessageBubble } from '../MessageBubble';
import type { Message } from '../../types';

vi.mock('../../services/api');

const message: Message = { id: 1, session_id: 's', role: 'user', content: 'Plan the trip', created_at: '', rag_sources: null };

afterEach(() => vi.useRealTimers());

describe('an unchanged message open for editing', () => {
    it('answers Send with an announced reason that fades out by itself, and sends nothing', () => {
        vi.useFakeTimers();
        const onEdit = vi.fn();
        render(<MessageBubble message={message} editing onEdit={onEdit} onEditCancel={() => undefined} />);
        const send = screen.getByRole('button', { name: 'Send' });
        expect(send).toBeEnabled();
        expect(send).toHaveAttribute('aria-disabled', 'true');

        fireEvent.click(send);

        expect(onEdit).not.toHaveBeenCalled();
        expect(screen.getByText('Change the message to save it.').closest('[aria-live="polite"]')).not.toBeNull();

        act(() => { vi.advanceTimersByTime(4100); });
        act(() => { vi.advanceTimersByTime(400); });
        expect(screen.queryByText('Change the message to save it.')).toBeNull();
    });

    it('sends once the text changes', () => {
        const onEdit = vi.fn();
        render(<MessageBubble message={message} editing onEdit={onEdit} onEditCancel={() => undefined} />);
        fireEvent.change(screen.getByLabelText('Edit your message'), { target: { value: 'Plan the trip to Rome' } });
        const send = screen.getByRole('button', { name: 'Send' });
        expect(send).not.toHaveAttribute('aria-disabled');
        fireEvent.click(send);
        expect(onEdit).toHaveBeenCalledWith(message, 'Plan the trip to Rome');
    });
});
