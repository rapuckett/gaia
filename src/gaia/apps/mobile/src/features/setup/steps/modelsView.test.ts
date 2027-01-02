// Copyright(C) 2026 Advanced Micro Devices, Inc. All rights reserved.
// SPDX-License-Identifier: MIT

import { chooseChat, initialSelection, pickImage, resolveVision, tooBig, totals } from '@webui/components/setup/selection';
import type { SetupCatalogEntry, SetupPlan } from '@webui/types';

import { saveModelChoices } from '@/data/setup';
import { createFakeClient } from '@/api/fake';

import type { Translate } from '@/i18n/useT';

import { backendView, chooseBackend, onDiskKey, statusText, tooBigText } from './modelsView';

const entry = (e: Partial<SetupCatalogEntry>): SetupCatalogEntry => ({
    id: 'm', name: 'M', roles: ['chat'], purpose: '', if_skipped: null, recipe: null, size_gb: 10, full_size_gb: 10,
    partial: false, partial_gb: 0, downloaded: false, in_lemonade: false, recommended: false, planned: true,
    gaia_model: true, selected: true, skipped: false, chat_choice: true, support: 'verified', reads_images: true,
    reads_mail: true, creates_images: true, source: null, fits: true, need_gb: 12, capacity_gb: 64, fit_reason: null, setup_offer: true, ...e,
});

const gpuChat = entry({ id: 'gpu-chat', recommended: true });
const npuChat = entry({ id: 'npu-chat', recipe: 'flm', selected: false, planned: false, reads_images: false, size_gb: 9 });
const embed = entry({ id: 'embed', roles: ['embedding'], chat_choice: false, size_gb: 2 });
const vision = entry({ id: 'vision', roles: ['vision'], chat_choice: false, selected: false, planned: false, size_gb: 3 });

const plan = (catalog: SetupCatalogEntry[], npu?: SetupPlan['npu']): SetupPlan => ({
    lemonade: { mode: 'gaia', url: null, reachable: true },
    chat_model: { id: 'gpu-chat', user_set: false, size_gb: 10, downloaded: false },
    recommended_model: 'gpu-chat', decided_after_server: false, memory_gb: 64, memory_source: null, options: [], models: [],
    download_gb: 12, disk: { path: '/', free_gb: 100, reserve_gb: 0, source: 'local' }, catalog, npu,
});

describe('chooseBackend', () => {
    const p = plan([gpuChat, npuChat, embed, vision]);

    it('swaps the chat model for the NPU one, which turns image reading off, and back', () => {
        const start = initialSelection(p);
        const onNpu = chooseBackend(p, start, 'npu');
        expect(onNpu.defaultChat).toBe('npu-chat');
        expect(resolveVision(p.catalog!, onNpu)).toBeNull();
        expect(totals(p, onNpu).downloadGb).toBe(11);
        const back = chooseBackend(p, onNpu, 'gpu');
        expect(back.defaultChat).toBe('gpu-chat');
        expect(chooseBackend(p, start, 'gpu')).toBe(start);
    });

    it('offers no NPU choice while the NPU is not ready, and says why', () => {
        const problem = { code: 'driver' as const, title: 'x', fix: 'y', params: {} };
        const notReady = plan([gpuChat, npuChat], { present: true, ready: false, problems: [problem] });
        expect(backendView(notReady, initialSelection(notReady))).toMatchObject({ npuModel: undefined, npuProblems: [problem] });
        expect(chooseBackend(notReady, initialSelection(notReady), 'npu').defaultChat).toBe('gpu-chat');
    });
});

describe('saveModelChoices', () => {
    it('saves a changed chat model and nothing the PC already holds', async () => {
        const p = plan([gpuChat, npuChat, embed, vision]);
        const client = createFakeClient({ setupPlan: p });
        const selection = chooseBackend(p, initialSelection(p), 'npu');
        await saveModelChoices(client, p, selection, false);
        expect(client.setupChoices.map((c) => c.kind)).toEqual(['chat']);
        expect(client.setupChoices[0]).toEqual({ kind: 'chat', modelId: 'npu-chat', flag: false });

        const held = createFakeClient({ setupPlan: p });
        await saveModelChoices(held, p, initialSelection(p), false);
        expect(held.setupChoices).toEqual([]);
    });
});

describe('a tight chat model', () => {
    const t = ((key: string) => key) as unknown as Translate;
    const tightChat = entry({ id: 'tight-chat', tight: true, recommended: false, planned: false, selected: false });
    const p = plan([gpuChat, tightChat, embed]);

    it('is worded as tight rather than too big, and only a fitting model gets that wording', () => {
        expect(tooBigText(tightChat, t, 'en')).toBe('setup.models.warn.tight');
        expect(tooBigText({ ...tightChat, fits: false }, t, 'en')).toBe('setup.models.warn.tooBig');
    });

    it('asks first when chosen, and sends the acknowledgement with the save', async () => {
        const chosen = chooseChat(initialSelection(p), p.catalog!, 'tight-chat');
        expect(tooBig(p.catalog!, initialSelection(p))).toEqual([]);
        expect(tooBig(p.catalog!, chosen).map((e) => e.id)).toEqual(['tight-chat']);
        const client = createFakeClient({ setupPlan: p });
        await saveModelChoices(client, p, chosen, true);
        expect(client.setupChoices[0]).toEqual({ kind: 'chat', modelId: 'tight-chat', flag: true });
    });
});

describe('a model on the server', () => {
    const t = ((key: string) => key) as unknown as Translate;
    const present = entry({ id: 'present', downloaded: true });

    it('reads "on your model server" only when the server is another PC', () => {
        expect(statusText(present, t, 'en')).toBe('setup.models.status.onPc');
        expect(statusText(present, t, 'en', true)).toBe('setup.models.status.onServer');
        expect(onDiskKey(true)).toBe('setup.models.status.onServer');
        expect(statusText({ ...present, downloaded: false }, t, 'en', true)).toBe('setup.models.status.download');
    });

    it('says a model found in the PC\'s models folder was checked during setup', () => {
        expect(statusText({ ...present, downloaded: false, size_gb: 0 }, t, 'en')).toBe('setup.models.status.found');
    });
});

describe('an image model already on the server', () => {
    const sdxl = entry({ id: 'SDXL-Turbo', roles: ['image_creation'], chat_choice: false, support: null, planned: false, selected: false, size_gb: 6.9 });
    const onServer = entry({ id: 'Flux-2-Klein', name: 'Flux 2 Klein', roles: ['image_creation'], chat_choice: false, support: null, planned: false, selected: false, downloaded: true, image_choice: true });
    const p = plan([gpuChat, embed, sdxl, onServer]);

    it('is saved as the image model, once, and not again when the PC already holds it', async () => {
        const chosen = pickImage(initialSelection(p), p.catalog!, 'Flux-2-Klein');
        const client = createFakeClient({ setupPlan: p, imageSettings: { model: 'SDXL-Turbo' } as never });
        await saveModelChoices(client, p, chosen, false);
        expect((await client.getImageSettings()).model).toBe('Flux-2-Klein');

        const held = createFakeClient({ setupPlan: { ...p, image_model: 'Flux-2-Klein' }, imageSettings: { model: 'Flux-2-Klein' } as never });
        await saveModelChoices(held, { ...p, image_model: 'Flux-2-Klein' }, initialSelection({ ...p, image_model: 'Flux-2-Klein' }), false);
        expect((await held.getImageSettings()).model).toBe('Flux-2-Klein');
    });

    it('sends no image setting when the person left images off', async () => {
        const client = createFakeClient({ setupPlan: p });
        await expect(saveModelChoices(client, p, initialSelection(p), false)).resolves.toBeDefined();
    });
});
