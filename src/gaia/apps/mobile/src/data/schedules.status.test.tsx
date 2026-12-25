// Copyright(C) 2026 Advanced Micro Devices, Inc. All rights reserved.
// SPDX-License-Identifier: MIT

import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { act, renderHook, waitFor } from '@testing-library/react-native';
import type { ReactNode } from 'react';

import type { Schedule } from '@/api/client.types';
import { createFakeClient } from '@/api/fake';

import { GaiaClientProvider } from './GaiaClientProvider';
import { useSchedules, useUpdateScheduleStatus } from './schedules';

const daily = { id: 's1', name: 'Daily', status: 'active' } as Schedule;

/** A PC that answers each Pause or Resume when the test says, and lists what it has applied. */
async function mount() {
    const client = createFakeClient();
    let applied: Schedule['status'] = 'active';
    const asked: { status: string; answer: () => void; refuse: () => void }[] = [];
    jest.spyOn(client, 'listSchedules').mockImplementation(async () => ({ schedules: [{ ...daily, status: applied }], total: 1 }));
    jest.spyOn(client, 'updateScheduleStatus').mockImplementation(
        (_name, status) =>
            new Promise((yes, no) => {
                asked.push({
                    status,
                    answer: () => {
                        applied = status as Schedule['status'];
                        yes({ ...daily, status: applied });
                    },
                    refuse: () => no(new Error('The PC said no.')),
                });
            }),
    );
    const queryClient = new QueryClient({ defaultOptions: { queries: { retry: false, gcTime: Infinity } } });
    const wrapper = ({ children }: { children: ReactNode }) => (
        <QueryClientProvider client={queryClient}>
            <GaiaClientProvider client={client}>{children}</GaiaClientProvider>
        </QueryClientProvider>
    );
    const hook = await renderHook(() => ({ list: useSchedules({ focused: false }), update: useUpdateScheduleStatus() }), { wrapper });
    await waitFor(() => expect(hook.result.current.list.data).toBeTruthy());
    const shown = () => hook.result.current.list.data!.schedules[0]!.status;
    const ask = async (status: 'active' | 'paused') => {
        let outcome: Promise<unknown> = Promise.resolve();
        // Returned inside an object, so awaiting `ask` doesn't wait for the PC's answer.
        await act(async () => {
            outcome = hook.result.current.update.mutateAsync({ name: 'Daily', status }).then(
                () => 'done',
                () => 'refused',
            );
        });
        return { outcome };
    };
    return { hook, asked, shown, ask };
}

describe('useUpdateScheduleStatus', () => {
    it('flips at once, and goes back when the PC refuses', async () => {
        const { asked, shown, ask } = await mount();
        const first = await ask('paused');
        await waitFor(() => expect(shown()).toBe('paused'));
        await act(async () => asked[0]!.refuse());
        await expect(first.outcome).resolves.toBe('refused');
        await waitFor(() => expect(shown()).toBe('active'));
    });

    it('keeps the new status when the list is read before the PC answers', async () => {
        const { hook, shown, ask } = await mount();
        await ask('paused');
        await waitFor(() => expect(shown()).toBe('paused'));
        await act(async () => {
            await hook.result.current.list.refetch();
        });
        expect(shown()).toBe('paused');
    });

    it('two quick taps reach the PC in order and end on the second', async () => {
        const { asked, shown, ask } = await mount();
        await ask('paused');
        await ask('active');
        await waitFor(() => expect(shown()).toBe('active'));
        expect(asked.map((a) => a.status)).toEqual(['paused']);
        await act(async () => asked[0]!.answer());
        await waitFor(() => expect(asked.map((a) => a.status)).toEqual(['paused', 'active']));
        expect(shown()).toBe('active');
        await act(async () => asked[1]!.answer());
        await waitFor(() => expect(shown()).toBe('active'));
    });

    it('goes back to what the PC has when only the second of two taps is refused', async () => {
        const { asked, shown, ask } = await mount();
        await ask('paused');
        await ask('active');
        await waitFor(() => expect(asked).toHaveLength(1));
        await act(async () => asked[0]!.answer());
        await waitFor(() => expect(asked).toHaveLength(2));
        await act(async () => asked[1]!.refuse());
        await waitFor(() => expect(shown()).toBe('paused'));
    });
});
