// Copyright(C) 2026 Advanced Micro Devices, Inc. All rights reserved.
// SPDX-License-Identifier: MIT

import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { fireEvent, render, screen } from '@testing-library/react-native';
import type { ReactNode } from 'react';
import { SafeAreaProvider } from 'react-native-safe-area-context';

import { createFakeClient } from '@/api/fake';
import { GaiaClientProvider } from '@/data';
import { ThemeProvider } from '@/ui';

import { FAILED_RESTORE } from './devScenes';
import { ModelNotices } from './ModelNotices';

it('shows the moved notice only after the failed restore is closed', async () => {
    const restore = { ...FAILED_RESTORE, moved_from: 'kimi-old', moved_to: 'kimi-new' };
    const client = createFakeClient({ activeModel: { provider: 'fireworks', model: 'kimi-new', label: null, remote: true, is_default: true, restore } });
    const queryClient = new QueryClient({ defaultOptions: { queries: { retry: false } } });
    const wrap = ({ children }: { children: ReactNode }) => (
        <QueryClientProvider client={queryClient}>
            <GaiaClientProvider client={client}>
                <SafeAreaProvider initialMetrics={{ frame: { x: 0, y: 0, width: 320, height: 568 }, insets: { top: 0, left: 0, right: 0, bottom: 0 } }}>
                    <ThemeProvider>{children}</ThemeProvider>
                </SafeAreaProvider>
            </GaiaClientProvider>
        </QueryClientProvider>
    );
    await render(<ModelNotices />, { wrapper: wrap });
    expect(await screen.findByTestId('model-restore-notice')).toBeTruthy();
    expect(screen.queryByTestId('retired-model-notice')).toBeNull();
    fireEvent.press(screen.getByLabelText('Dismiss'));
    expect(await screen.findByTestId('retired-model-notice')).toBeTruthy();
});
