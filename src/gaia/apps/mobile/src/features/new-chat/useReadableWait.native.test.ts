// Copyright(C) 2026 Advanced Micro Devices, Inc. All rights reserved.
// SPDX-License-Identifier: MIT

import { act, renderHook } from '@testing-library/react-native';

import { useReadableWait } from './useReadableWait';

describe('the line about a wait', () => {
    beforeEach(() => jest.useFakeTimers());
    afterEach(() => jest.useRealTimers());
    const pass = (ms: number) => act(async () => void (await jest.advanceTimersByTimeAsync(ms)));
    const mount = (line: string | null) => renderHook((p: { line: string | null }) => useReadableWait(p.line), { initialProps: { line } });

    it('never shows for a short wait', async () => {
        const { result, rerender } = await mount('0s');
        await pass(600);
        expect(result.current).toBeNull();
        await rerender({ line: null });
        await pass(3_000);
        expect(result.current).toBeNull();
    });

    it('stays long enough to read when the wait ends right after it came', async () => {
        const { result, rerender } = await mount('0s');
        await pass(1_000);
        await rerender({ line: '1s' });
        expect(result.current).toBe('1s');
        await rerender({ line: null });
        await pass(1_000);
        expect(result.current).toBe('1s');
        await pass(600);
        expect(result.current).toBeNull();
    });
});
