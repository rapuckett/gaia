// Copyright(C) 2026 Advanced Micro Devices, Inc. All rights reserved.
// SPDX-License-Identifier: MIT

import { act, renderHook } from '@testing-library/react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { useApprovalArming } from '../useApprovalArming';

describe('a layout switch', () => {
    beforeEach(() => vi.useFakeTimers());
    afterEach(() => vi.useRealTimers());

    it('gets the whole wait, also before the first arming', () => {
        const { result } = renderHook(() => useApprovalArming<'allow'>(() => null, () => []));
        const wait = (ms: number) => act(() => { vi.advanceTimersByTime(ms); });
        const click = () => {
            let counted = false;
            act(() => { counted = result.current.accepts({ detail: 1 }, 'allow'); });
            return counted;
        };
        for (const ms of [300, 350, 250]) {
            wait(ms);
            act(() => result.current.rearm());
        }
        act(() => result.current.rearm(true));
        wait(150);
        expect(click()).toBe(false);
        act(() => result.current.rearm());
        wait(150);
        expect(click()).toBe(false);
        wait(150);
        expect(click()).toBe(true);
    });
});
