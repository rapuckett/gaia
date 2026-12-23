// Copyright(C) 2026 Advanced Micro Devices, Inc. All rights reserved.
// SPDX-License-Identifier: MIT

import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { render, screen } from '@testing-library/react-native';
import type { ReactNode } from 'react';
import { Platform } from 'react-native';
import { SafeAreaProvider } from 'react-native-safe-area-context';

import { createFakeClient } from '@/api/fake';
import { GaiaClientProvider } from '@/data';
import { translator } from '@/i18n/useT';
import { ThemeProvider } from '@/ui';
import { SheetHost } from '@/ui/overlays/SheetHost';

import { PrivacyUndo } from './PrivacyUndo';

const describeNative = Platform.OS === 'web' ? describe.skip : describe;
const t = translator('en');

describeNative('Settings › Privacy › Undo history', () => {
    it('says nothing changes until Save, because saving can remove old copies at once', async () => {
        const wrapper = ({ children }: { children: ReactNode }) => (
            <QueryClientProvider client={new QueryClient({ defaultOptions: { queries: { retry: false } } })}>
                <GaiaClientProvider client={createFakeClient({ undoSettings: { retention_days: 30, max_mb: 500, used_bytes: 0, turns: 0, path: '/tmp/undo' } })}>
                    <SafeAreaProvider initialMetrics={{ frame: { x: 0, y: 0, width: 390, height: 800 }, insets: { top: 0, left: 0, right: 0, bottom: 0 } }}>
                        <ThemeProvider>
                            <SheetHost>{children}</SheetHost>
                        </ThemeProvider>
                    </SafeAreaProvider>
                </GaiaClientProvider>
            </QueryClientProvider>
        );
        await render(<PrivacyUndo initialOpen />, { wrapper });
        expect(await screen.findByText(t('settings.undo.saveHint'))).toBeTruthy();
    });
});
