// Copyright(C) 2026 Advanced Micro Devices, Inc. All rights reserved.
// SPDX-License-Identifier: MIT

import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { useEffect, useState, type ReactNode } from 'react';
import { View } from 'react-native';

import type { GaiaClient } from '@/api/client.types';
import { GaiaClientProvider } from '@/data/GaiaClientProvider';
import { useConnectionStore } from '@/state/connection';
import { useDemoStore } from '@/state/demo';
import { ThemeProvider, useTheme } from '@/ui';

import { enterDemoState, leaveDemoState } from './appState';
import { createDemoClient } from './demoClient';
import { useLeaveDemo } from './useLeaveDemo';

/** Clears and swaps the app's state once the app is off screen, so its last writes land on the side they belong to. */
function useDemoTransitions(pcQueries: QueryClient): void {
    const phase = useDemoStore((s) => s.phase);
    const connected = useConnectionStore((s) => s.connection !== null);
    const leave = useLeaveDemo();
    useEffect(() => {
        if (phase !== 'entering' && phase !== 'leaving') return;
        // A task later, after the promises the screens left behind have settled.
        const timer = setTimeout(() => {
            if (phase === 'leaving') {
                try {
                    leaveDemoState();
                } finally {
                    useDemoStore.setState({ phase: 'off' });
                }
            } else if (useConnectionStore.getState().connection) {
                useDemoStore.setState({ phase: 'off' });
            } else {
                try {
                    pcQueries.clear();
                    enterDemoState();
                    useDemoStore.setState({ phase: 'on' });
                } catch (error) {
                    console.error('The demo could not start', error);
                    useDemoStore.setState({ phase: 'off', failed: true });
                }
            }
        }, 0);
        return () => clearTimeout(timer);
    }, [phase, pcQueries]);
    // The demo and a PC never run together, however the PC came to be connected.
    useEffect(() => {
        if (phase === 'on' && connected) leave(false);
    }, [phase, connected, leave]);
}

/** The app's background, for the moment nothing of either side is on screen. */
function Blank() {
    const { colors } = useTheme();
    return <View style={{ flex: 1, backgroundColor: colors.bgPrimary }} />;
}

function DemoData({ children }: { children: ReactNode }) {
    const [client] = useState(() => createDemoClient());
    const [queries] = useState(() => new QueryClient({ defaultOptions: { queries: { retry: false } } }));
    useEffect(() => () => queries.clear(), [queries]);
    return (
        <QueryClientProvider client={queries}>
            <GaiaClientProvider client={client}>{children}</GaiaClientProvider>
        </QueryClientProvider>
    );
}

/** What the app talks to: the paired PC, or the demo's sample data with a query cache of its own. Changing sides remounts the app. */
export function AppSession({ client, queries, children }: { client: GaiaClient | null; queries: QueryClient; children: ReactNode }) {
    const phase = useDemoStore((s) => s.phase);
    useDemoTransitions(queries);
    if (phase === 'on') return <DemoData>{children}</DemoData>;
    if (phase !== 'off') {
        return (
            // Not UIProvider: its sheet host would draw a sheet the demo left open, without the data around it.
            <ThemeProvider>
                <Blank />
            </ThemeProvider>
        );
    }
    return (
        <QueryClientProvider client={queries}>
            <GaiaClientProvider client={client}>{children}</GaiaClientProvider>
        </QueryClientProvider>
    );
}
