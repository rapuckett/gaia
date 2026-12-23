// Copyright(C) 2026 Advanced Micro Devices, Inc. All rights reserved.
// SPDX-License-Identifier: MIT

import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { act, renderHook } from '@testing-library/react-native';
import { createElement, type ReactNode } from 'react';

import type { SystemStatus } from '@/api/client.types';
import { STATUS_IDLE_POLL_MS, STATUS_POLL_MS } from '@/api/constants';

import { markBackendStalled, resetBackendHealth, statusPollMs, useStatusHealth } from './queries';

describe('the status poll', () => {
    it('stays scheduled when the PC is healthy, so an idle app notices it going away', () => {
        const healthy = { lemonade_running: true } as SystemStatus;
        expect(statusPollMs(healthy, false)).toBe(STATUS_IDLE_POLL_MS);
        expect(statusPollMs(healthy, true)).toBe(STATUS_POLL_MS);
    });
});

describe('the status health when the paired PC changes', () => {
    it('starts the next PC with a clean record', async () => {
        const queryClient = new QueryClient();
        const wrapper = ({ children }: { children: ReactNode }) => createElement(QueryClientProvider, { client: queryClient }, children);
        const { result } = await renderHook(() => useStatusHealth(), { wrapper });
        await act(async () => markBackendStalled(queryClient));
        expect(result.current.stalled).toBe(true);
        await act(async () => resetBackendHealth(queryClient));
        expect(result.current).toEqual({ slow: false, lost: false, slowPending: false, stalled: false });
    });
});
