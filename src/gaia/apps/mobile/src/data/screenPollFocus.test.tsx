// Copyright(C) 2026 Advanced Micro Devices, Inc. All rights reserved.
// SPDX-License-Identifier: MIT

import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { act, renderHook } from '@testing-library/react-native';
import type { ReactNode } from 'react';

import { SCHEDULES_POLL_MS } from '@/api/constants';
import { createFakeClient } from '@/api/fake';

import { GaiaClientProvider } from './GaiaClientProvider';
import { useResourceUsage } from './queries';
import { useSchedules } from './schedules';

function wrapperFor(client: ReturnType<typeof createFakeClient>) {
    const queryClient = new QueryClient({ defaultOptions: { queries: { retry: false, gcTime: Infinity } } });
    return function Wrapper({ children }: { children: ReactNode }) {
        return (
            <QueryClientProvider client={queryClient}>
                <GaiaClientProvider client={client}>{children}</GaiaClientProvider>
            </QueryClientProvider>
        );
    };
}

describe('screen polls while the screen is hidden under another', () => {
    beforeEach(() => jest.useFakeTimers());
    afterEach(() => jest.useRealTimers());

    it('re-reads the schedules only while focused', async () => {
        const client = createFakeClient({});
        const list = jest.spyOn(client, 'listSchedules');
        const view = await renderHook(({ focused }: { focused: boolean }) => useSchedules({ focused }), { wrapper: wrapperFor(client), initialProps: { focused: false } });
        await act(async () => {});
        expect(list).toHaveBeenCalledTimes(1);
        await act(async () => { jest.advanceTimersByTime(SCHEDULES_POLL_MS * 3); });
        expect(list).toHaveBeenCalledTimes(1);

        await view.rerender({ focused: true });
        await act(async () => { jest.advanceTimersByTime(SCHEDULES_POLL_MS); });
        expect(list.mock.calls.length).toBeGreaterThan(1);
    });

    it('re-reads the resource use only while focused', async () => {
        const client = createFakeClient({});
        const read = jest.spyOn(client, 'getResourceUsage');
        const view = await renderHook(({ focused }: { focused: boolean }) => useResourceUsage(true, { focused }), { wrapper: wrapperFor(client), initialProps: { focused: false } });
        await act(async () => {});
        const first = read.mock.calls.length;
        expect(first).toBe(1);
        await act(async () => { jest.advanceTimersByTime(60_000); });
        expect(read).toHaveBeenCalledTimes(first);

        await view.rerender({ focused: true });
        await act(async () => { jest.advanceTimersByTime(60_000); });
        expect(read.mock.calls.length).toBeGreaterThan(first);
    });
});
