// Copyright(C) 2026 Advanced Micro Devices, Inc. All rights reserved.
// SPDX-License-Identifier: MIT

import { render, screen } from '@testing-library/react-native';
import { Platform } from 'react-native';
import { SafeAreaProvider } from 'react-native-safe-area-context';

import type { SetupCatalogEntry } from '@webui/types';

import { translator } from '@/i18n/useT';
import { ThemeProvider } from '@/ui';

import { ModelRadio } from './ModelRows';

const describeNative = Platform.OS === 'web' ? describe.skip : describe;
const t = translator('en');

const entry = (e: Partial<SetupCatalogEntry>): SetupCatalogEntry => ({
    id: 'chat', name: 'Big Chat', roles: ['chat'], purpose: '', if_skipped: null, recipe: null, size_gb: 10, full_size_gb: 10,
    partial: false, partial_gb: 0, downloaded: false, in_lemonade: false, recommended: false, planned: false,
    gaia_model: true, selected: false, skipped: false, chat_choice: true, support: 'verified', reads_images: true,
    reads_mail: true, creates_images: true, source: null, fits: true, need_gb: 12, capacity_gb: 64, fit_reason: null, setup_offer: true, ...e,
});

async function show(e: SetupCatalogEntry) {
    await render(
        <SafeAreaProvider initialMetrics={{ frame: { x: 0, y: 0, width: 390, height: 800 }, insets: { top: 0, left: 0, right: 0, bottom: 0 } }}>
            <ThemeProvider><ModelRadio entry={e} checked={false} recommended={false} onPick={() => undefined} /></ThemeProvider>
        </SafeAreaProvider>,
    );
}

describeNative('setup model rows', () => {
    it('tags a model on an untested backend, and only that one', async () => {
        await show(entry({ backend_untested: true }));
        expect(screen.getByText(t('setup.label.untestedBackend'))).toBeTruthy();
    });

    it('shows no tag where the server marks the backend tested', async () => {
        await show(entry({ backend_untested: false }));
        expect(screen.queryByText(t('setup.label.untestedBackend'))).toBeNull();
    });
});
