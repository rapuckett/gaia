// Copyright(C) 2026 Advanced Micro Devices, Inc. All rights reserved.
// SPDX-License-Identifier: MIT

import { createHash } from 'node:crypto';

import { CHAT_CONTEXT, loadOptions, MEASURED_SETTINGS, smallModelLoadOptions, systemPrompt } from './engineConfig';
import { OFFLINE_MODELS } from './modelFiles';
import { OFFLINE_SYSTEM_PROMPT } from './offlineSystemPrompt.gen';

const LARGE = OFFLINE_MODELS.large;
const SMALL = OFFLINE_MODELS.small;
const MODEL_PLAN = LARGE.plan!;

describe('offline engine config', () => {
    it("sets what the engine's header requires before the first load", () => {
        const { settings } = loadOptions(LARGE, '/m');
        for (const name of ['TF_QWEN4_ROUTED', 'TF_QWEN4_RESIDENT_Q8', 'TF_QWEN4_EXPERT_CACHE_MB']) expect(settings[name]).toBeDefined();
        expect(settings).toEqual({ ...MEASURED_SETTINGS, TF_QWEN4_EXPERT_CACHE_MB: '1536' });
        expect(loadOptions(LARGE, '/m').model).toBe('qwen4-35b-a3b');
    });

    it('names the large model, so the native side picks TensorFold', () => {
        expect(loadOptions(LARGE, '/m').model).toBe('qwen4-35b-a3b');
    });

    it('loads the small model on llama.cpp with its own switches only', () => {
        expect(smallModelLoadOptions('/s')).toEqual({ model: 'qwen3.5-2b-q4', modelDir: '/s', context: CHAT_CONTEXT, settings: {}, system: systemPrompt('qwen3.5-2b-q4') });
        expect(smallModelLoadOptions('/s', { LLAMA_SEED: '7' }).settings).toEqual({ LLAMA_SEED: '7' });
        expect(() => smallModelLoadOptions('/s', { TF_QWEN4_ROUTED: '1' })).toThrow(/TF_QWEN4_ROUTED is not a llama.cpp setting/);
    });

    it('lets a run override a switch or the cache, and refuses names the engine never reads', () => {
        const options = loadOptions(LARGE, '/m', { TF_QWEN4_EXPERT_Q2: '1', TF_QWEN4_EXPERT_FORECAST: '4' }, 2560);
        expect(options.settings).toMatchObject({ TF_QWEN4_EXPERT_Q2: '1', TF_QWEN4_EXPERT_FORECAST: '4', TF_QWEN4_EXPERT_CACHE_MB: '2560' });
        expect(() => loadOptions(LARGE, '/m', { PATH: '/tmp' })).toThrow(/PATH is not an engine setting/);
        expect(() => loadOptions(LARGE, '/m', {}, 0)).toThrow(/whole number of MB/);
    });

    it('downloads every file of one pinned commit, 46.9 GB, with a sha256 for each weight file', () => {
        expect(MODEL_PLAN.revision).toBe('b5e5f103d0413640b83981af5b9cb932fd0e6d53');
        expect(MODEL_PLAN.repo).toBe('RadixArk/Qwen4-35B-A3B-NVFP4');
        expect(LARGE.bytes).toBe(46_920_532_176);
        const paths = MODEL_PLAN.files.map((f) => f.path);
        expect(new Set(paths).size).toBe(paths.length);
        const shards = MODEL_PLAN.files.filter((f) => f.path.endsWith('.safetensors'));
        expect(shards).toHaveLength(11);
        for (const shard of shards) expect(shard.sha256).toMatch(/^[0-9a-f]{64}$/);
        expect(paths).toEqual(expect.arrayContaining(['config.json', 'tokenizer-compat/chat_template.jinja', 'tokenizer-compat/tokenizer.json']));
    });

    it('puts tokenizer.json at the top of the folder, where the engine loads it, since the repo keeps it only in tokenizer-compat/', () => {
        expect(MODEL_PLAN.files.some((f) => f.path === 'tokenizer.json')).toBe(false);
        expect(MODEL_PLAN.copies).toEqual([{ from: 'tokenizer-compat/tokenizer.json', to: 'tokenizer.json' }]);
    });

    it('names the model folder as the repo does, which a Finder copy from the Mac keeps', () => {
        expect(MODEL_PLAN.repo.split('/')[1]).toBe(LARGE.folder);
        // Builds 40 to 42 downloaded into this folder, so its name never changes.
        expect(LARGE.folder).toBe('Qwen4-35B-A3B-NVFP4');
    });

    it('sends the Small model through its own load, with llama.cpp switches only', () => {
        expect(loadOptions(SMALL, '/m')).toEqual(smallModelLoadOptions('/m'));
        expect(() => loadOptions(SMALL, '/m', { TF_QWEN4_ROUTED: '1' })).toThrow(/not a llama\.cpp setting/);
    });

    it('loads both models with the offline system prompt, named by its sha256 and its cost on that model', () => {
        for (const model of [LARGE, SMALL]) {
            const { system } = loadOptions(model, '/m');
            expect(system?.text).toBe(OFFLINE_SYSTEM_PROMPT.text);
            expect(system?.sha256).toBe(createHash('sha256').update(OFFLINE_SYSTEM_PROMPT.text, 'utf8').digest('hex'));
            expect(system?.tokens).toBe(OFFLINE_SYSTEM_PROMPT.tokens[model.engineId]);
            expect(system?.tokens).toBeGreaterThan(0);
        }
    });

    it("never takes the engine's system-prompt switch as a setting, so no run's prompt goes unrecorded", () => {
        expect(() => loadOptions(LARGE, '/m', { TF_QWEN4_SYSTEM: 'Be a pirate.' })).toThrow(/TF_QWEN4_SYSTEM is set from the offline system prompt/);
    });

    it('gives each model its own folder', () => {
        expect(SMALL.folder).not.toBe(LARGE.folder);
        expect(SMALL.folder).toMatch(/^[A-Za-z0-9][A-Za-z0-9._-]*$/);
    });
});
