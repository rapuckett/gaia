// Copyright(C) 2026 Advanced Micro Devices, Inc. All rights reserved.
// SPDX-License-Identifier: MIT

import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { act, render, screen } from '@testing-library/react-native';
import type { ReactNode } from 'react';
import { Platform } from 'react-native';
import { SafeAreaProvider } from 'react-native-safe-area-context';

import { createFakeClient } from '@/api/fake';
import { GaiaClientProvider, scheduleKeys } from '@/data';
import { SCHEDULE_SCENES } from '@/features/schedules/devScenes';
import { ThemeProvider } from '@/ui';
import { SheetHost } from '@/ui/overlays/SheetHost';

import { ChatDrawerContent } from './ChatDrawerContent';

jest.mock('expo-router', () => ({ useIsFocused: () => true, useRouter: () => ({ replace: jest.fn(), push: jest.fn() }) }));

const describeNative = Platform.OS === 'web' ? describe.skip : describe;

describeNative('the drawer Scheduled row', () => {
    it('shows the eyes and is announced as running only while a task runs', async () => {
        const [running, idle] = SCHEDULE_SCENES.running.data.schedules!;
        const queries = new QueryClient({ defaultOptions: { queries: { retry: false } } });
        const client = createFakeClient({ schedules: [idle!] });
        await render(<ChatDrawerContent onSelect={() => {}} routeNames={['schedules']} />, {
            wrapper: ({ children }: { children: ReactNode }) => (
                <QueryClientProvider client={queries}>
                    <GaiaClientProvider client={client}>
                        <SafeAreaProvider initialMetrics={{ frame: { x: 0, y: 0, width: 390, height: 800 }, insets: { top: 0, left: 0, right: 0, bottom: 0 } }}>
                            <ThemeProvider><SheetHost>{children}</SheetHost></ThemeProvider>
                        </SafeAreaProvider>
                    </GaiaClientProvider>
                </QueryClientProvider>
            ),
        });
        const eyes = () => screen.queryByTestId('status-eyes-tool', { includeHiddenElements: true });
        await screen.findByText('Scheduled');
        expect(eyes()).toBeNull();
        expect(screen.queryByLabelText('Scheduled, Running…')).toBeNull();

        await act(async () => {
            queries.setQueryData(scheduleKeys.list, { schedules: [running!, idle!], total: 2 });
        });
        expect(await screen.findByLabelText('Scheduled, Running…')).toBeTruthy();
        expect(eyes()).toBeTruthy();
    });
});
