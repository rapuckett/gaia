// Copyright(C) 2026 Advanced Micro Devices, Inc. All rights reserved.
// SPDX-License-Identifier: MIT

import { act, fireEvent, render, screen } from '@testing-library/react';
import { StrictMode, useState } from 'react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { DURATION, EXIT_MARGIN } from '../../motion/spec';
import { ConfirmSheet } from '../ConfirmSheet';

function Harness({ onConfirm = vi.fn() }: { onConfirm?: () => void }) {
    const [open, setOpen] = useState(false);
    return (
        <>
            <button type="button" onClick={() => setOpen(true)}>Opener</button>
            {open && (
                <ConfirmSheet
                    title="Delete it?"
                    confirmLabel="Delete"
                    cancelLabel="Keep"
                    onConfirm={() => { onConfirm(); setOpen(false); }}
                    onCancel={() => setOpen(false)}
                />
            )}
        </>
    );
}

const leftover = () => document.querySelectorAll('.confirm-overlay');

beforeEach(() => vi.useFakeTimers());
afterEach(() => vi.useRealTimers());

describe('ConfirmSheet exit', () => {
    it('fades out after cancel: inert during the exit, gone after it, focus back at once', () => {
        render(<Harness />);
        const opener = screen.getByRole('button', { name: 'Opener' });
        opener.focus();
        fireEvent.click(opener);
        expect(screen.getByRole('alertdialog')).toBeInTheDocument();
        expect(leftover()).toHaveLength(1);

        fireEvent.click(screen.getByRole('button', { name: 'Keep' }));
        expect(screen.queryByRole('alertdialog')).toBeNull();
        expect(document.activeElement).toBe(opener);
        const copy = leftover();
        expect(copy).toHaveLength(1);
        expect(copy[0]).toHaveAttribute('aria-hidden', 'true');
        expect(copy[0]).toHaveAttribute('inert');
        expect(copy[0]).toHaveClass('is-exiting');
        expect(document.querySelector('[aria-modal="true"]')).toBeNull();

        act(() => { vi.advanceTimersByTime(DURATION.fast + EXIT_MARGIN); });
        expect(leftover()).toHaveLength(0);
    });

    it('calls onConfirm at once, before the fade ends', () => {
        const onConfirm = vi.fn();
        render(<Harness onConfirm={onConfirm} />);
        fireEvent.click(screen.getByRole('button', { name: 'Opener' }));
        fireEvent.click(screen.getByRole('button', { name: 'Delete' }));
        expect(onConfirm).toHaveBeenCalledTimes(1);
        expect(leftover()).toHaveLength(1);
        act(() => { vi.advanceTimersByTime(DURATION.fast + EXIT_MARGIN); });
        expect(leftover()).toHaveLength(0);
    });

    it('leaves no stray copy while open under StrictMode', () => {
        render(<StrictMode><Harness /></StrictMode>);
        fireEvent.click(screen.getByRole('button', { name: 'Opener' }));
        expect(leftover()).toHaveLength(1);
        expect(screen.getByRole('alertdialog')).toBeInTheDocument();
    });
});
