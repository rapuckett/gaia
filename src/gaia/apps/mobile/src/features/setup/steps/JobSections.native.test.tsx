// Copyright(C) 2026 Advanced Micro Devices, Inc. All rights reserved.
// SPDX-License-Identifier: MIT

import { fireEvent, render, screen } from '@testing-library/react-native';
import type { ReactNode } from 'react';
import { Platform } from 'react-native';
import { SafeAreaProvider } from 'react-native-safe-area-context';

import { initialSelection, type Selection } from '@webui/components/setup/selection';
import type { SetupCatalogEntry, SetupPlan } from '@webui/types';

import { ThemeProvider } from '@/ui';

import { JobModels } from './JobSections';

const describeNative = Platform.OS === 'web' ? describe.skip : describe;

const entry = (e: Partial<SetupCatalogEntry>): SetupCatalogEntry => ({
    id: 'm', name: 'M', roles: ['chat'], purpose: '', if_skipped: null, recipe: null, size_gb: 10, full_size_gb: 10,
    partial: false, partial_gb: 0, downloaded: false, in_lemonade: false, recommended: false, planned: true,
    gaia_model: true, selected: true, skipped: false, chat_choice: true, support: 'verified', reads_images: false,
    reads_mail: true, creates_images: true, source: null, fits: true, need_gb: 12, capacity_gb: 64, fit_reason: null, setup_offer: true, ...e,
});

const chat = entry({ id: 'chat', name: 'Chat One', downloaded: true });
const sdxl = entry({ id: 'sdxl', name: 'SDXL Turbo', roles: ['image_creation'], chat_choice: false, support: null, planned: false, selected: false, size_gb: 6.9 });
const flux = entry({ id: 'flux', name: 'Flux 2 Klein', roles: ['image_creation'], chat_choice: false, support: null, planned: false, selected: false, downloaded: true, image_choice: true });

const plan = (catalog: SetupCatalogEntry[], remote: boolean): SetupPlan => ({
    lemonade: { mode: remote ? 'external' : 'gaia', url: null, reachable: true, remote },
    chat_model: { id: 'chat', user_set: false, size_gb: 10, downloaded: true },
    recommended_model: 'chat', decided_after_server: false, memory_gb: 64, memory_source: null, options: [], models: [],
    download_gb: 0, disk: { path: '/', free_gb: 100, reserve_gb: 0, source: 'local' }, catalog,
});

const wrap = ({ children }: { children: ReactNode }) => (
    <SafeAreaProvider initialMetrics={{ frame: { x: 0, y: 0, width: 390, height: 800 }, insets: { top: 0, left: 0, right: 0, bottom: 0 } }}>
        <ThemeProvider>{children}</ThemeProvider>
    </SafeAreaProvider>
);

const show = async (p: SetupPlan, selection: Selection = initialSelection(p), onSelection: (s: Selection) => void = () => undefined) => {
    await render(<JobModels plan={p} selection={selection} onSelection={onSelection} />, { wrapper: wrap });
};

describeNative('JobModels on a model server', () => {
    it('says a downloaded model is on the model server only when the server is another PC', async () => {
        await show(plan([chat], true));
        expect((await screen.findAllByText('On your model server')).length).toBeGreaterThan(0);
        expect(screen.queryByText('On your PC')).toBeNull();
    });

    it('keeps "On this PC" for a server on this PC', async () => {
        await show(plan([chat], false));
        expect((await screen.findAllByText('On your PC')).length).toBeGreaterThan(0);
        expect(screen.queryByText('On your model server')).toBeNull();
    });

    it('names a chat model that has not been tested for images, instead of saying images need a model', async () => {
        await show(plan([{ ...chat, vision_label: true }], true));
        expect(await screen.findByText("Chat One hasn't been tested for reading images, so we picked a tested model for that job.")).toBeTruthy();
    });

    it('offers the server image models beside SDXL-Turbo and Off for now, and picks one', async () => {
        const p = plan([chat, sdxl, flux], true);
        const picked: Selection[] = [];
        await show(p, initialSelection(p), (s) => picked.push(s));
        expect(await screen.findByText('Your model server already has image models. Use one of them, or download SDXL-Turbo.')).toBeTruthy();
        expect(screen.getByLabelText('SDXL Turbo')).toBeTruthy();
        expect(screen.getByLabelText('Off for now')).toBeTruthy();
        fireEvent.press(screen.getByLabelText('Flux 2 Klein'));
        expect(picked.at(-1)?.image).toBe('flux');
    });

    it('shows the plain SDXL-Turbo checkbox when the server has no image model', async () => {
        await show(plan([chat, sdxl], true));
        expect(await screen.findByText('Makes pictures from a description')).toBeTruthy();
        expect(screen.queryByLabelText('Off for now')).toBeNull();
    });
});
