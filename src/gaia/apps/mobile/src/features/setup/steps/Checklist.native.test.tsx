// Copyright(C) 2026 Advanced Micro Devices, Inc. All rights reserved.
// SPDX-License-Identifier: MIT

import { render, screen } from '@testing-library/react-native';
import type { ReactNode } from 'react';
import { Platform } from 'react-native';
import { SafeAreaProvider } from 'react-native-safe-area-context';

import { initialSelection } from '@webui/components/setup/selection';
import type { SetupCatalogEntry, SetupPlan } from '@webui/types';

import { ThemeProvider } from '@/ui';

import { ModelChecklist } from './Checklist';

const describeNative = Platform.OS === 'web' ? describe.skip : describe;

const entry = (e: Partial<SetupCatalogEntry>): SetupCatalogEntry => ({
    id: 'm', name: 'M', roles: ['chat'], purpose: '', if_skipped: null, recipe: null, size_gb: 10, full_size_gb: 10,
    partial: false, partial_gb: 0, downloaded: false, in_lemonade: false, recommended: false, planned: true,
    gaia_model: true, selected: true, skipped: false, chat_choice: true, support: 'verified', reads_images: false,
    reads_mail: true, creates_images: true, source: null, fits: true, need_gb: 12, capacity_gb: 64, fit_reason: null, setup_offer: true, ...e,
});

const chat = entry({ id: 'chat', name: 'Chat One', downloaded: true });

const plan = (remote: boolean): SetupPlan => ({
    lemonade: { mode: remote ? 'external' : 'gaia', url: null, reachable: true, remote },
    chat_model: { id: 'chat', user_set: false, size_gb: 10, downloaded: true },
    recommended_model: 'chat', decided_after_server: false, memory_gb: 64, memory_source: null, options: [], models: [],
    download_gb: 0, disk: { path: '/', free_gb: 100, reserve_gb: 0, source: 'local' }, catalog: [chat],
});

const wrap = ({ children }: { children: ReactNode }) => (
    <SafeAreaProvider initialMetrics={{ frame: { x: 0, y: 0, width: 390, height: 800 }, insets: { top: 0, left: 0, right: 0, bottom: 0 } }}>
        <ThemeProvider>{children}</ThemeProvider>
    </SafeAreaProvider>
);

const show = async (p: SetupPlan) => {
    await render(
        <ModelChecklist plan={p} selection={initialSelection(p)} onToggle={() => undefined} onDefaultChat={() => undefined} />,
        { wrapper: wrap },
    );
};

describeNative('ModelChecklist on a model server', () => {
    it('says a downloaded model is on the model server when the server is another PC', async () => {
        await show(plan(true));
        expect((await screen.findAllByText('On your model server')).length).toBeGreaterThan(0);
        expect(screen.queryByText('On your PC')).toBeNull();
    });

    it('keeps "On your PC" when the server is on this PC', async () => {
        await show(plan(false));
        expect((await screen.findAllByText('On your PC')).length).toBeGreaterThan(0);
        expect(screen.queryByText('On your model server')).toBeNull();
    });
});
