// Copyright(C) 2026 Advanced Micro Devices, Inc. All rights reserved.
// SPDX-License-Identifier: MIT

/** The shared reason line: announced politely, one at a time, gone after about 4 s. */

import { act, fireEvent, render, screen } from '@testing-library/react';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { TapReason, TAP_REASON_MS, useTapReason } from '../TapReason';

function Two() {
    const a = useTapReason();
    const b = useTapReason();
    return (
        <>
            <button onClick={() => a.show('Reason A')}>a</button>
            <button onClick={() => b.show('Reason B')}>b</button>
            <TapReason message={a.reason?.message ?? null} />
            <TapReason message={b.reason?.message ?? null} />
        </>
    );
}

afterEach(() => vi.useRealTimers());

describe('TapReason', () => {
    it('keeps a polite live region mounted, shows one reason at a time and clears it after about 4 s', () => {
        vi.useFakeTimers();
        render(<Two />);
        expect(document.querySelectorAll('[aria-live="polite"]')).toHaveLength(2);

        fireEvent.click(screen.getByText('a'));
        expect(screen.getByText('Reason A').closest('[aria-live="polite"]')).not.toBeNull();

        fireEvent.click(screen.getByText('b'));
        act(() => { vi.advanceTimersByTime(400); });
        expect(screen.queryByText('Reason A')).toBeNull();
        expect(screen.getByText('Reason B')).toBeInTheDocument();

        act(() => { vi.advanceTimersByTime(TAP_REASON_MS + 100); });
        act(() => { vi.advanceTimersByTime(400); });
        expect(screen.queryByText('Reason B')).toBeNull();
    });
});
