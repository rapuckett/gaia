// Copyright(C) 2026 Advanced Micro Devices, Inc. All rights reserved.
// SPDX-License-Identifier: MIT

import { initialSelection } from '@webui/components/setup/selection';
import type { PreflightReport, SetupCatalogEntry, SetupPlan } from '@webui/types';
import type { ProviderSummary } from '@webui/types/api.gen';

import type { Translate } from '@/i18n/useT';

import { cloudIsBlocked, planReasons, planView, startOptions } from './plan';

const entry = (e: Partial<SetupCatalogEntry>): SetupCatalogEntry => ({
    id: 'm', name: 'M', roles: ['chat'], purpose: '', if_skipped: null, recipe: null, size_gb: 10, full_size_gb: 10,
    partial: false, partial_gb: 0, downloaded: false, in_lemonade: false, recommended: false, planned: true,
    gaia_model: true, selected: true, skipped: false, chat_choice: true, support: 'verified', reads_images: false,
    reads_mail: true, creates_images: true, source: null, fits: true, need_gb: 12, capacity_gb: 64, fit_reason: null, setup_offer: true, ...e,
});

const plan = (catalog: SetupCatalogEntry[], free: number | null): SetupPlan => ({
    lemonade: { mode: 'gaia', url: null, reachable: true },
    chat_model: { id: 'chat', user_set: false, size_gb: 10, downloaded: false },
    recommended_model: 'chat', decided_after_server: false, memory_gb: 64, memory_source: null, options: [], models: [],
    download_gb: 12, disk: { path: '/', free_gb: free, reserve_gb: 0, source: 'local' }, catalog,
});

const chat = entry({ id: 'chat', size_gb: 10 });
const embed = entry({ id: 'embed', roles: ['embedding'], chat_choice: false, size_gb: 2 });
const view = (p: SetupPlan, pre?: PreflightReport) => planView(p, initialSelection(p), pre);

describe('planView', () => {
    it('adds up what will download and the space left after it', () => {
        const v = view(plan([chat, embed], 100));
        expect(v.pending.map((e) => e.id)).toEqual(['chat', 'embed']);
        expect(v.totals).toMatchObject({ downloadGb: 12, afterGb: 88 });
        expect(v.short).toBeNull();
    });

    it('says how much to free when the disk is short', () => {
        expect(view(plan([chat, embed], 5)).short).toMatchObject({ needGb: 12, freeGb: 5, freeUpGb: 7 });
    });

    it('names a bigger verified model the memory cannot hold, but never the chosen one', () => {
        const big = entry({ id: 'big', fits: false, fit_code: 'memory', planned: false, selected: false, recommended: false });
        expect(view(plan([chat, embed, big], 100)).bigger?.id).toBe('big');
        expect(view(plan([chat, embed], 100)).bigger).toBeUndefined();
    });

    it('is blocked only when the PC reports blockers and is not compatible', () => {
        const p = plan([chat], 100);
        const pre = { compatible: false, blockers: ['No 64-bit processor'] } as PreflightReport;
        expect(view(p, pre)).toMatchObject({ blocked: true, blockers: ['No 64-bit processor'] });
        expect(view(p, { ...pre, compatible: true }).blocked).toBe(false);
        expect(view(p).blocked).toBe(false);
    });

    it('runs on the NPU for an NPU model, else on the graphics chip when it is known', () => {
        const npu = entry({ id: 'chat', recipe: 'flm' });
        expect(view(plan([npu], 100)).onNpu).toBe(true);
        expect(view(plan([chat], 100), { gpu_name: 'Radeon' } as PreflightReport)).toMatchObject({ onNpu: false, gpuName: 'Radeon' });
    });
});

describe('cloudIsBlocked', () => {
    const provider = (id: string, blocked: boolean) => ({ id, blocked }) as ProviderSummary;
    it('blocks the cloud card only while Local only blocks every cloud provider', () => {
        expect(cloudIsBlocked([provider('local', false), provider('fireworks', true), provider('amd', true)])).toBe(true);
        expect(cloudIsBlocked([provider('fireworks', true), provider('amd', false)])).toBe(false);
        expect(cloudIsBlocked(undefined)).toBe(false);
    });
});

describe('startOptions', () => {
    it('starts with the ticked models setup does not plan, and the confirmed low disk', () => {
        const extra = entry({ id: 'extra', planned: false, selected: false, chat_choice: false });
        const p = plan([chat, extra], 100);
        const selection = initialSelection(p);
        const ticked = { ...selection, ticked: new Set([...selection.ticked, 'extra']) };
        expect(startOptions(p, ticked, true, true)).toEqual({ acknowledgeLowDisk: true, keepTrying: true, extraModels: ['extra'] });
        expect(startOptions(p, selection, false, false).extraModels).toEqual([]);
    });
});

describe('planReasons', () => {
    const say = (key: string) => key;
    const t = say as unknown as Translate;
    const big = entry({ id: 'big', fits: false, fit_code: 'memory', planned: false, selected: false, recommended: false });
    const reasons = (catalog: SetupCatalogEntry[], left: number | null | undefined, chosen: boolean) => {
        const p = { ...plan(catalog, 100), left_for_apps_gb: left };
        return planReasons(view(p), chosen, t, 'en');
    };

    it('puts the headroom line after "evaluated" and before the fit line, only for GAIA\'s own pick with a known figure', () => {
        expect(reasons([chat, big], 12, false)).toEqual([
            'setup.plan.why.evaluated', 'setup.plan.why.headroom', 'setup.plan.why.fits', 'setup.plan.why.private', 'setup.plan.why.bigger',
        ]);
        expect(reasons([chat, big], 12, true)).not.toContain('setup.plan.why.headroom');
        expect(reasons([chat, big], null, false)).not.toContain('setup.plan.why.headroom');
        expect(reasons([chat, big], undefined, false)).not.toContain('setup.plan.why.headroom');
    });

    it('swaps the fit line for the tight note and drops the bigger-model pitch for a tight chat model', () => {
        expect(reasons([{ ...chat, tight: true }, big], 1, false)).toEqual([
            'setup.plan.why.evaluated', 'setup.plan.why.headroom', 'setup.models.warn.tight', 'setup.plan.why.private',
        ]);
    });
});

describe('a model server on another PC', () => {
    const t = ((key: string) => key) as unknown as Translate;
    const big = entry({ id: 'big', fits: false, fit_code: 'memory', planned: false, selected: false, recommended: false });
    const remote = (catalog: SetupCatalogEntry[]): SetupPlan => ({
        ...plan(catalog, 100), left_for_apps_gb: 12, gpu_name: 'Radeon PRO W7900', lemonade: { mode: 'external', url: 'http://10.0.0.5:13305', reachable: true, remote: true },
    });

    it('words the memory and privacy lines for the server and drops the left-for-apps line', () => {
        expect(planReasons(view(remote([chat, big])), false, t, 'en')).toEqual([
            'setup.plan.why.evaluated', 'setup.plan.why.fitsRemote', 'setup.plan.why.privateRemote', 'setup.plan.why.biggerRemote',
        ]);
    });

    it('keeps the plain wording for a model server on this PC', () => {
        expect(view(plan([chat], 100)).remote).toBe(false);
        expect(view(remote([chat])).remote).toBe(true);
    });

    it('runs on the GPU setup sized models for, ahead of the first one the PC lists', () => {
        const pre = { gpu_name: 'Radeon 780M', gpu_names: ['Radeon 780M', 'Radeon PRO W7900'] } as PreflightReport;
        expect(view(remote([chat]), pre).gpuName).toBe('Radeon PRO W7900');
        expect(view(plan([chat], 100), pre).gpuName).toBe('Radeon 780M');
    });
});
