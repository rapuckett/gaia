// Copyright(C) 2026 Advanced Micro Devices, Inc. All rights reserved.
// SPDX-License-Identifier: MIT

import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { render, screen } from '@testing-library/react-native';
import { Platform } from 'react-native';
import { SafeAreaProvider } from 'react-native-safe-area-context';

import { translator } from '@/i18n/useT';
import { UIProvider } from '@/ui';
import { sheetStore } from '@/ui/overlays/sheetStore';

import { FolderChip } from './FolderChip';

const describeNative = Platform.OS === 'web' ? describe.skip : describe;

describeNative('FolderChip folder picker sheet', () => {
    beforeEach(() => sheetStore.reset());

    it('has one heading, the sheet's, and no second close button', async () => {
        const client = new QueryClient({ defaultOptions: { queries: { retry: false, gcTime: Infinity } } });
        const folder = { path: '/Users/Shared/GAIA demo', name: 'GAIA demo', gaia_folder: false, choosable: true } as never;
        await render(
            <SafeAreaProvider initialMetrics={{ frame: { x: 0, y: 0, width: 390, height: 800 }, insets: { top: 0, left: 0, right: 0, bottom: 0 } }}>
                <QueryClientProvider client={client}>
                    <UIProvider>
                        <FolderChip folder={folder} initialPicking />
                    </UIProvider>
                </QueryClientProvider>
            </SafeAreaProvider>,
        );
        const titles = Object.values(sheetStore.getState().entries).map((e) => e.title);
        expect(titles).toEqual([translator('en')('pick.title')]);
        expect(screen.getByTestId('folder-picker', { includeHiddenElements: true })).toBeTruthy();
        expect(screen.queryByLabelText(translator('en')('pick.label'), { includeHiddenElements: true })).toBeNull();
        expect(screen.queryByTestId('folder-picker-close', { includeHiddenElements: true })).toBeNull();
        client.clear();
    });
});
