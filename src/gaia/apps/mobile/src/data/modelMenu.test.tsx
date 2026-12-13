// Copyright(C) 2026 Advanced Micro Devices, Inc. All rights reserved.
// SPDX-License-Identifier: MIT

import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { act, renderHook } from '@testing-library/react-native';
import type { ReactNode } from 'react';

import { DOWNLOAD_POLL_MS } from '@/api/constants';
import { GaiaApiError } from '@/api/errors';
import { createFakeClient } from '@/api/fake';

import { GaiaClientProvider } from './GaiaClientProvider';
import { modelMenuKeys, useModelDisplayName, useProviderModels } from './modelMenu';

describe('the model menu list', () => {
    beforeEach(() => jest.useFakeTimers());
    afterEach(() => jest.useRealTimers());

    it('keeps a failed list failed while the menu stays open, instead of loading again on every poll', async () => {
        const client = createFakeClient({});
        const calls = jest.fn();
        client.listProviderModels = async () => {
            calls();
            throw new GaiaApiError(502, 'Lemonade answered /system-info with HTTP 404.');
        };
        // The app's own retry default, so the poll and the retries race as they do on a phone.
        const queryClient = new QueryClient({ defaultOptions: { queries: { retry: 3 } } });
        const wrapper = ({ children }: { children: ReactNode }) => (
            <QueryClientProvider client={queryClient}>
                <GaiaClientProvider client={client}>{children}</GaiaClientProvider>
            </QueryClientProvider>
        );
        const menu = await renderHook(() => useProviderModels('local', true), { wrapper });

        await act(async () => {
            await jest.advanceTimersByTimeAsync(30_000);
        });
        expect(menu.result.current.isError).toBe(true);
        expect(menu.result.current.isLoading).toBe(false);
        const settled = calls.mock.calls.length;
        await act(async () => {
            await jest.advanceTimersByTimeAsync(DOWNLOAD_POLL_MS * 10);
        });
        expect(calls).toHaveBeenCalledTimes(settled);
        expect(menu.result.current.isError).toBe(true);
        await menu.unmount();
        queryClient.clear();
    });
});

describe('reading cached model names', () => {
    it('never registers a fetcher: invalidating the caches raises no skipToken error, and a changed cache renames the model', async () => {
        const errors = jest.spyOn(console, 'error').mockImplementation(() => undefined);
        const queryClient = new QueryClient({ defaultOptions: { queries: { retry: false, gcTime: Infinity } } });
        queryClient.setQueryData(modelMenuKeys.models('local'), { models: [{ id: 'm1', display_name: 'Old name' }] });
        const wrapper = ({ children }: { children: ReactNode }) => <QueryClientProvider client={queryClient}>{children}</QueryClientProvider>;
        const names = await renderHook(() => useModelDisplayName(), { wrapper });
        expect(names.result.current('m1')).toBe('Old name');

        await act(async () => {
            await queryClient.invalidateQueries({ queryKey: modelMenuKeys.active });
            await queryClient.invalidateQueries({ queryKey: modelMenuKeys.models('local') });
        });
        await act(async () => {
            queryClient.setQueryData(modelMenuKeys.models('local'), { models: [{ id: 'm1', display_name: 'New name' }] });
        });

        expect(names.result.current('m1')).toBe('New name');
        expect(errors.mock.calls.flat().map(String).join('\n')).not.toContain('skipToken');
        errors.mockRestore();
        await names.unmount();
        queryClient.clear();
    });
});
