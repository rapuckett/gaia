// Copyright(C) 2026 Advanced Micro Devices, Inc. All rights reserved.
// SPDX-License-Identifier: MIT

import { act, fireEvent, render, screen } from '@testing-library/react';
import { Profiler, StrictMode, useState } from 'react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { openLayerCount } from '../../../hooks/useEscapeToClose';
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

describe('ConfirmSheet exit', () => {
    beforeEach(() => vi.useFakeTimers());
    afterEach(() => vi.useRealTimers());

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

it('focuses Cancel before a destructive confirmation can be painted, including a corrected count', () => {
    // Record focus at the commit, before a later effect could make an unfocused dialog look safe.
    const focus: (Element | null)[] = [];
    const layers: number[] = [];
    const initial = openLayerCount();
    const sheet = (count: number) => (
        <Profiler id="confirmation" onRender={() => {
            focus.push(document.activeElement);
            layers.push(openLayerCount());
        }}>
            <ConfirmSheet
                key={count}
                title={`Delete ${count} memories?`}
                confirmLabel="Delete"
                cancelLabel="Cancel"
                danger
                onConfirm={vi.fn()}
                onCancel={vi.fn()}
            />
        </Profiler>
    );
    const { rerender } = render(sheet(217));
    expect(layers[0]).toBe(initial + 1);
    expect(focus[0]).toBe(screen.getByRole('button', { name: 'Cancel' }));
    screen.getByRole('button', { name: 'Delete' }).focus();
    focus.length = 0;
    layers.length = 0;
    rerender(sheet(218));
    expect(layers[0]).toBe(initial + 1);
    expect(focus[0]).toBe(screen.getByRole('button', { name: 'Cancel' }));
});

it.each([false, true])('returns focus to the re-enabled opener unless focus moved elsewhere (moved: %s)', async (moved) => {
    const view = (open: boolean, busy: boolean) => (
        <>
            <button type="button" disabled={busy}>Change setting</button>
            <button type="button">Other action</button>
            {open && (
                <ConfirmSheet
                    title="Change setting?"
                    confirmLabel="Confirm"
                    cancelLabel="Cancel"
                    onConfirm={vi.fn()}
                    onCancel={vi.fn()}
                    busy={busy}
                />
            )}
        </>
    );
    const { rerender } = render(view(false, false));
    const opener = screen.getByRole('button', { name: 'Change setting' });
    opener.focus();
    rerender(view(true, false));
    expect(screen.getByRole('button', { name: 'Cancel' })).toHaveFocus();
    rerender(view(true, true));
    expect(opener).toBeDisabled();
    rerender(view(false, false));
    const other = screen.getByRole('button', { name: 'Other action' });
    if (moved) other.focus();
    await Promise.resolve();
    expect(moved ? other : opener).toHaveFocus();
});
