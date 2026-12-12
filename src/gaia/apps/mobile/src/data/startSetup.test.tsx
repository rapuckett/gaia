// Copyright(C) 2026 Advanced Micro Devices, Inc. All rights reserved.
// SPDX-License-Identifier: MIT

import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { act, renderHook } from '@testing-library/react-native';
import type { ReactNode } from 'react';

import type { SetupRunStatus } from '@/api/client.types';
import { createFakeClient } from '@/api/fake';

import { GaiaClientProvider } from './GaiaClientProvider';
import { queryKeys } from './queries';
import { useStartSetup } from './setup';

async function mount(last: Partial<SetupRunStatus> | null) {
    const client = createFakeClient({});
    const queryClient = new QueryClient({ defaultOptions: { queries: { retry: false }, mutations: { retry: false } } });
    if (last) queryClient.setQueryData(queryKeys.setupStatus, { state: 'failed', ...last });
    const wrapper = ({ children }: { children: ReactNode }) => (
        <QueryClientProvider client={queryClient}>
            <GaiaClientProvider client={client}>{children}</GaiaClientProvider>
        </QueryClientProvider>
    );
    const { result } = await renderHook(() => useStartSetup(), { wrapper });
    return { client, result, queryClient };
}

describe('starting setup again', () => {
    it("keeps a failed cloud run's Retry and Resume on the cloud", async () => {
        const { client, result, queryClient } = await mount({ skip_chat_model: true });
        await act(async () => void (await result.current.mutateAsync({ options: {} })));
        queryClient.setQueryData(queryKeys.setupStatus, { state: 'failed', skip_chat_model: true });
        await act(async () => void (await result.current.mutateAsync({ options: {} })));
        expect(client.setupStarts).toHaveLength(2);
        for (const start of client.setupStarts) expect(start).toMatchObject({ skipChatModel: true });
    });

    it("keeps a local run's Retry local, and lets a new plan start local after a cloud run", async () => {
        const local = await mount({ skip_chat_model: false });
        await act(async () => void (await local.result.current.mutateAsync({ options: {} })));
        expect(local.client.setupStarts[0]).toMatchObject({ skipChatModel: false });
        const cloud = await mount({ skip_chat_model: true });
        await act(async () => void (await cloud.result.current.mutateAsync({ options: {}, skipChatModel: false })));
        expect(cloud.client.setupStarts[0]).toMatchObject({ skipChatModel: false });
    });
});
