// Copyright(C) 2026 Advanced Micro Devices, Inc. All rights reserved.
// SPDX-License-Identifier: MIT

import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { render, screen } from '@testing-library/react-native';
import type { ComponentProps } from 'react';
import { Platform } from 'react-native';
import { SafeAreaProvider } from 'react-native-safe-area-context';

import type { GpuMemoryStatus } from '@webui/types';

import { createFakeClient } from '@/api/fake';
import { GaiaClientProvider } from '@/data';
import { useLocaleStore } from '@/state/locale';
import { ThemeProvider } from '@/ui';

import { GPU } from '../devScenes';

import { GpuScreen } from './GpuScreen';

const describeNative = Platform.OS === 'web' ? describe.skip : describe;
// A part of the Arabic sentence that no other line on the screen has.
const ARABIC = 'يُضبط هذا في';

beforeEach(() => useLocaleStore.getState().setLocale('ar'));
afterEach(() => useLocaleStore.getState().setLocale(null));

async function show(status: GpuMemoryStatus) {
    await render(
        <SafeAreaProvider initialMetrics={{ frame: { x: 0, y: 0, width: 390, height: 800 }, insets: { top: 0, left: 0, right: 0, bottom: 0 } }}>
            <QueryClientProvider client={new QueryClient({ defaultOptions: { queries: { retry: false, gcTime: Infinity } } })}>
                <GaiaClientProvider client={createFakeClient({ gpuMemory: status })}>
                    <ThemeProvider>
                        <GpuScreen ctx={{} as ComponentProps<typeof GpuScreen>['ctx']} close={() => {}} />
                    </ThemeProvider>
                </GaiaClientProvider>
            </QueryClientProvider>
        </SafeAreaProvider>,
    );
    await screen.findByTestId('gpu-split');
}

const PC_TEXT = 'Set the graphics memory by hand.';

describeNative('the graphics-memory reason', () => {
    it('is worded in the person’s language on Windows', async () => {
        await show({ ...GPU, method_reason: PC_TEXT });
        expect(screen.getByText(new RegExp(ARABIC))).toBeTruthy();
        expect(screen.queryByText(new RegExp(PC_TEXT))).toBeNull();
    });

    it('stays the PC’s own text elsewhere', async () => {
        await show({ ...GPU, os: 'linux', method_reason: PC_TEXT });
        expect(screen.getByText(new RegExp(PC_TEXT))).toBeTruthy();
        expect(screen.queryByText(new RegExp(ARABIC))).toBeNull();
    });
});
