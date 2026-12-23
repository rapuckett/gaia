// Copyright(C) 2026 Advanced Micro Devices, Inc. All rights reserved.
// SPDX-License-Identifier: MIT

/** While a reply runs, Delete and Resend say why they wait instead of doing nothing. */

import { fireEvent, render, screen } from '@testing-library/react';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import { TranscriptRow, type TranscriptRowProps } from '../TranscriptRow';
import type { Message } from '../../types';

const user: Message = {
    id: 5, session_id: 's', role: 'user', content: 'Summarize this',
    created_at: '2026-07-16T00:00:00.000Z', rag_sources: null,
};

function row(over: Partial<TranscriptRowProps> = {}) {
    const props: TranscriptRowProps = {
        message: user, busy: true, readOnly: false, unsent: false, isLast: false, comparing: false, comparison: null,
        laterCount: 0, editing: false, editDraft: null,
        onDelete: vi.fn(), onResend: vi.fn(), onEditStart: vi.fn(), onEditDraft: vi.fn(), onEdit: vi.fn(), onEditCancel: vi.fn(),
        onRegenerate: vi.fn(), onRetryWith: vi.fn(), onTryAgain: vi.fn(), onContinue: vi.fn(), onKeepAnswer: vi.fn(), onCloseComparison: vi.fn(),
        ...over,
    };
    return { props, ...render(<TranscriptRow {...props} />) };
}

beforeEach(() => vi.clearAllMocks());

describe('Delete and Resend during a reply', () => {
    it('Delete shows its line at once, does not arm, and does not delete', () => {
        const { props } = row();
        fireEvent.click(screen.getByRole('button', { name: 'Delete message' }));
        expect(screen.getByRole('alert')).toHaveTextContent('Wait for the reply to finish, or stop it, then delete.');
        expect(screen.getByRole('button', { name: 'Delete message' })).not.toHaveClass('confirm');
        fireEvent.click(screen.getByRole('button', { name: 'Delete message' }));
        expect(props.onDelete).not.toHaveBeenCalled();
    });

    it('Resend shows its line at once and does nothing else', () => {
        const { props } = row();
        fireEvent.click(screen.getByRole('button', { name: 'Resend message' }));
        expect(screen.getByRole('alert')).toHaveTextContent('Wait for the reply to finish, or stop it, then send this again.');
        expect(props.onResend).not.toHaveBeenCalled();
    });

    it('offers a separate Stop button that stops the reply', () => {
        const onStopReply = vi.fn();
        row({ onStopReply });
        fireEvent.click(screen.getByRole('button', { name: 'Resend message' }));
        fireEvent.click(screen.getByRole('button', { name: 'Stop' }));
        expect(onStopReply).toHaveBeenCalledTimes(1);
    });

    it('has no Stop button when the reply cannot be stopped from here', () => {
        row();
        fireEvent.click(screen.getByRole('button', { name: 'Resend message' }));
        expect(screen.queryByRole('button', { name: 'Stop' })).toBeNull();
    });

    it('works as before once the reply ends', () => {
        const { props } = row({ busy: false });
        fireEvent.click(screen.getByRole('button', { name: 'Delete message' }));
        expect(screen.queryByRole('alert')).toBeNull();
        expect(screen.getByRole('button', { name: 'Confirm delete message' })).toHaveClass('confirm');
        fireEvent.click(screen.getByRole('button', { name: 'Confirm delete message' }));
        expect(props.onDelete).toHaveBeenCalledWith(5);
    });

    it('shows busy on the Resend that is running, and locks the others', () => {
        const { unmount } = row({ busy: false, resendState: 'running' });
        const button = screen.getByRole('button', { name: 'Resend message' });
        expect(button).toHaveAttribute('aria-busy', 'true');
        expect(button).toBeDisabled();
        unmount();
        row({ busy: false, resendState: 'locked' });
        expect(screen.getByRole('button', { name: 'Resend message' })).toBeDisabled();
        expect(screen.getByRole('button', { name: 'Resend message' })).not.toHaveAttribute('aria-busy');
    });
});
