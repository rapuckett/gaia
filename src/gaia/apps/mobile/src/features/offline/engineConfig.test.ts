// Copyright(C) 2026 Advanced Micro Devices, Inc. All rights reserved.
// SPDX-License-Identifier: MIT

import { loadOptions, MEASURED_SETTINGS, modelFileUrl, OFFLINE_MODEL } from './engineConfig';

describe('offline engine config', () => {
    it("sets what the engine's header requires before the first load", () => {
        const { settings } = loadOptions('/m');
        for (const name of ['TF_QWEN4_ROUTED', 'TF_QWEN4_RESIDENT_Q8', 'TF_QWEN4_EXPERT_CACHE_MB']) expect(settings[name]).toBeDefined();
        expect(settings).toEqual({ ...MEASURED_SETTINGS, TF_QWEN4_EXPERT_CACHE_MB: '1536' });
    });

    it('lets a run override a switch or the cache, and refuses names the engine never reads', () => {
        const options = loadOptions('/m', { TF_QWEN4_EXPERT_Q2: '1', TF_QWEN4_EXPERT_FORECAST: '4' }, 2560);
        expect(options.settings).toMatchObject({ TF_QWEN4_EXPERT_Q2: '1', TF_QWEN4_EXPERT_FORECAST: '4', TF_QWEN4_EXPERT_CACHE_MB: '2560' });
        expect(() => loadOptions('/m', { PATH: '/tmp' })).toThrow(/PATH is not an engine setting/);
        expect(() => loadOptions('/m', {}, 0)).toThrow(/whole number of MB/);
    });

    it('downloads from a pinned commit only', () => {
        const revision = 'a'.repeat(40);
        expect(modelFileUrl({ repo: OFFLINE_MODEL.repo, revision }, 'tokenizer-compat/chat template.jinja')).toBe(
            `https://huggingface.co/RadixArk/Qwen4-35B-A3B-NVFP4/resolve/${revision}/tokenizer-compat/chat%20template.jinja`,
        );
        expect(() => modelFileUrl({ repo: OFFLINE_MODEL.repo, revision: 'main' }, 'config.json')).toThrow(/40-character commit/);
    });
});
