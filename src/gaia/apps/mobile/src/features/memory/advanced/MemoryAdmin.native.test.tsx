// Copyright(C) 2026 Advanced Micro Devices, Inc. All rights reserved.
// SPDX-License-Identifier: MIT

import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { fireEvent, render, screen, waitFor } from '@testing-library/react-native';
import type { ReactNode } from 'react';
import { Platform } from 'react-native';
import { SafeAreaProvider } from 'react-native-safe-area-context';

import type { MemoryStats } from '@/api/client.types';
import { GaiaApiError } from '@/api/errors';
import { createFakeClient } from '@/api/fake';
import { GaiaClientProvider } from '@/data';
import { useConnectionStore } from '@/state/connection';
import { ThemeProvider } from '@/ui';
import { SheetHost } from '@/ui/overlays/SheetHost';

import { MemoryAdmin } from './MemoryAdmin';

// The web project's renderer can't mount react-native-web's DOM or the sheet host.
const describeNative = Platform.OS === 'web' ? describe.skip : describe;

const stats = (total: number) => ({ knowledge: { total } }) as unknown as MemoryStats;
const ON = { memory_enabled: true, mcp_memory_enabled: false, system_discovery_consent: false };
const CHANGED = 'The number of saved memories changed. Nothing was deleted. Check the new total before continuing.';
const countChanged = (current: number) =>
    new GaiaApiError(409, 'Memory count changed.', undefined, undefined, { status: 'memory_count_changed', message: 'Memory count changed.', current_count: current });

/** The delete card with a PC that answers the count with `total` and each delete with the next of `answers`. */
async function mountDelete(total: number | Error, answers: (Error | null)[] = [null]) {
    const client = createFakeClient({ memorySettings: ON });
    const getMemoryStats = jest.fn(async () => {
        if (total instanceof Error) throw total;
        return stats(total);
    });
    const clearAllMemory = jest.fn(async (_expected?: number) => {
        const answer = answers.shift() ?? null;
        if (answer) throw answer;
        return { knowledge: 3, tool_history: 0, conversations: 1 };
    });
    const notify = jest.fn();
    const queryClient = new QueryClient({ defaultOptions: { queries: { retry: false } } });
    const wrap = ({ children }: { children: ReactNode }) => (
        <QueryClientProvider client={queryClient}>
            <GaiaClientProvider client={{ ...client, getMemoryStats, clearAllMemory }}>
                <SafeAreaProvider initialMetrics={{ frame: { x: 0, y: 0, width: 390, height: 800 }, insets: { top: 0, left: 0, right: 0, bottom: 0 } }}>
                    <ThemeProvider>
                        <SheetHost>{children}</SheetHost>
                    </ThemeProvider>
                </SafeAreaProvider>
            </GaiaClientProvider>
        </QueryClientProvider>
    );
    await render(<MemoryAdmin settings={ON} notify={notify} />, { wrapper: wrap });
    await fireEvent.press(screen.getByTestId('memory-delete'));
    return { getMemoryStats, clearAllMemory, notify, queryClient };
}

describeNative('MemoryAdmin: how many memories Delete all removes', () => {
    it('shows the total before asking and sends it with the delete', async () => {
        const { clearAllMemory, notify, queryClient } = await mountDelete(3);
        expect(await screen.findByText('Delete all 3 memories and history?')).toBeTruthy();
        expect(clearAllMemory).not.toHaveBeenCalled();
        await fireEvent.press(screen.getByTestId('memory-wipe-confirm'));
        await waitFor(() => expect(notify).toHaveBeenCalledWith(expect.objectContaining({ tone: 'info' })));
        expect(clearAllMemory.mock.calls).toEqual([[3]]);
        queryClient.clear();
    });

    it('with no memories left, asks about the history', async () => {
        const { clearAllMemory, queryClient } = await mountDelete(0);
        expect(await screen.findByText('Clear memory history?')).toBeTruthy();
        expect(screen.getByText('Clear history')).toBeTruthy();
        expect(clearAllMemory).not.toHaveBeenCalled();
        queryClient.clear();
    });

    it('says nothing was deleted when the total changed, and deletes only after a fresh yes', async () => {
        const { clearAllMemory, notify, queryClient } = await mountDelete(3, [countChanged(5), null]);
        await screen.findByText('Delete all 3 memories and history?');
        await fireEvent.press(screen.getByTestId('memory-wipe-confirm'));
        expect(await screen.findByText(CHANGED)).toBeTruthy();
        expect(screen.getByText('Delete all 5 memories and history?')).toBeTruthy();
        expect(clearAllMemory.mock.calls).toEqual([[3]]);
        expect(notify).not.toHaveBeenCalled();
        await fireEvent.press(screen.getByTestId('memory-wipe-confirm'));
        await waitFor(() => expect(clearAllMemory.mock.calls).toEqual([[3], [5]]));
        queryClient.clear();
    });

    it('does not offer to delete when the total cannot be read', async () => {
        const { clearAllMemory, notify, queryClient } = await mountDelete(new GaiaApiError(503, 'Memory is not available.'));
        await waitFor(() => expect(notify).toHaveBeenCalledWith(expect.objectContaining({ tone: 'danger' })));
        expect(screen.queryByTestId('memory-wipe-confirm')).toBeNull();
        expect(clearAllMemory).not.toHaveBeenCalled();
        queryClient.clear();
    });
});

describeNative('MemoryAdmin', () => {
    it('Delete all asks twice, then deletes once', async () => {
        const settings = { memory_enabled: true, mcp_memory_enabled: false, system_discovery_consent: false };
        const client = createFakeClient({ memorySettings: settings, memoryStats: [stats(2)] });
        const notify = jest.fn();
        const queryClient = new QueryClient({ defaultOptions: { queries: { retry: false } } });
        const wrap = ({ children }: { children: ReactNode }) => (
            <QueryClientProvider client={queryClient}>
                <GaiaClientProvider client={client}>
                    <SafeAreaProvider initialMetrics={{ frame: { x: 0, y: 0, width: 390, height: 800 }, insets: { top: 0, left: 0, right: 0, bottom: 0 } }}>
                        <ThemeProvider>
                            <SheetHost>{children}</SheetHost>
                        </ThemeProvider>
                    </SafeAreaProvider>
                </GaiaClientProvider>
            </QueryClientProvider>
        );
        await render(<MemoryAdmin settings={settings} notify={notify} />, { wrapper: wrap });

        fireEvent.press(screen.getByTestId('memory-delete'));
        await screen.findByTestId('memory-wipe-confirm');
        expect(client.memoryWipes.clears).toBe(0);

        fireEvent.press(screen.getByTestId('memory-wipe-confirm'));
        await waitFor(() => expect(client.memoryWipes.clears).toBe(1));
        await waitFor(() => expect(notify).toHaveBeenCalledWith(expect.objectContaining({ tone: 'info' })));
        expect(client.memoryWipes.reinitializes).toBe(0);
        queryClient.clear();
    });

    it('on a paired phone, Reset and discovery-on are available and Reset reinitializes once confirmed', async () => {
        useConnectionStore.setState({ connection: { baseUrl: 'https://pc.local:4443', pcId: 'pc-1', pinned: true } });
        try {
            const off = { memory_enabled: true, mcp_memory_enabled: false, system_discovery_consent: false };
            const client = createFakeClient({ memorySettings: off });
            const queryClient = new QueryClient({ defaultOptions: { queries: { retry: false } } });
            const wrap = ({ children }: { children: ReactNode }) => (
                <QueryClientProvider client={queryClient}>
                    <GaiaClientProvider client={client}>
                        <SafeAreaProvider initialMetrics={{ frame: { x: 0, y: 0, width: 390, height: 800 }, insets: { top: 0, left: 0, right: 0, bottom: 0 } }}>
                            <ThemeProvider>
                                <SheetHost>{children}</SheetHost>
                            </ThemeProvider>
                        </SafeAreaProvider>
                    </GaiaClientProvider>
                </QueryClientProvider>
            );
            await render(<MemoryAdmin settings={off} notify={jest.fn()} />, { wrapper: wrap });
            expect(screen.queryByTestId('memory-discovery-pc-only')).toBeNull();
            expect(screen.queryByTestId('memory-reinit-pc-only')).toBeNull();
            expect(screen.getByTestId('memory-switch-discovery')).toBeEnabled();
            expect(screen.getByTestId('memory-reinit')).toBeEnabled();

            fireEvent.press(screen.getByTestId('memory-reinit'));
            await screen.findByTestId('memory-wipe-confirm');
            expect(client.memoryWipes.reinitializes).toBe(0);
            fireEvent.press(screen.getByTestId('memory-wipe-confirm'));
            await waitFor(() => expect(client.memoryWipes.reinitializes).toBe(1));
            queryClient.clear();
        } finally {
            useConnectionStore.setState({ connection: null });
        }
    });
});
