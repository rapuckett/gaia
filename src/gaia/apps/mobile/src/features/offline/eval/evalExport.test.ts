// Copyright(C) 2026 Advanced Micro Devices, Inc. All rights reserved.
// SPDX-License-Identifier: MIT

import AsyncStorage from '@react-native-async-storage/async-storage';
import { readFileSync, writeFileSync } from 'node:fs';
import { resolve } from 'node:path';

import { fakeOfflineEngine, runRecord } from '@/test-support/fakeOfflineEngine';

import type { OfflineRunRecord } from '../../../../optional-modules/gaia-offline-engine';
import { systemPrompt } from '../engineConfig';
import { offlineTaskSet } from '../offlineEvalTasks';
import { useOfflineStore } from '../offlineStore';
import { deviceClassOf, enginePins } from './buildInfo';
import { buildExport, exportFileName, ExportMissing, missingFacts, shareEvalExport, type ExportFacts } from './evalExport';
import type { SavedEvalRun } from './evalRun';
import { evalTiming, useOfflineEvalStore } from './evalRunner';

let mockNative: ReturnType<typeof fakeOfflineEngine>['native'] | null = null;
jest.mock('../../../../optional-modules/gaia-offline-engine', () => ({ offlineEngine: () => mockNative }));
// The web project's expo-constants reads app.config.ts, which needs APP_ENV; the export's build facts are given here instead.
jest.mock('expo-constants', () => ({ __esModule: true, default: { expoConfig: { version: 'test' } } }));
jest.mock('expo-keep-awake', () => ({ activateKeepAwakeAsync: jest.fn(async () => undefined), deactivateKeepAwake: jest.fn(async () => undefined) }));

/** The judge's intake test (tests/unit/eval/test_phone_eval_export_fixture.py) runs validate_export on this file. */
const FIXTURE = resolve(__dirname, '../../../../../../../../tests/fixtures/eval/phone_offline_export.json');
const REWRITE = 'GAIA_WRITE_PHONE_EVAL_FIXTURE';

const TASKS = offlineTaskSet();
const SMALL = 'qwen3.5-2b-q4' as const;
const FACTS: ExportFacts = {
    build: { version: '0.1.0', number: '45', commit: '0123456789abcdef0123456789abcdef01234567' },
    device: { model: 'iPhone17,2', model_name: 'iPhone 16 Pro Max', os_version: '26.1', device_class: 'iphone16promax', memory_bytes: 8 * 1024 ** 3 },
    pins: enginePins('small'),
};

const record = (runId: string): OfflineRunRecord => runRecord(runId, { model: SMALL, systemPrompt: { sha256: systemPrompt(SMALL).sha256, tokens: systemPrompt(SMALL).tokens } });

/** A whole run on the fake engine: a fixed reply per turn, and one task the engine can never finish. */
async function finishedRun(): Promise<SavedEvalRun> {
    const engine = fakeOfflineEngine();
    mockNative = engine.native;
    engine.native.telemetry.mockImplementation(() => ({ footprintBytes: 1, peakFootprintBytes: 1, availableBytes: 5_000_000_000, thermalState: 0, batteryLevel: 1, batteryState: 'full', lowPower: false }));
    const failing = TASKS.tasks[9].turns[0].user_message;
    engine.native.chat.mockImplementation(async (runId: string, text?: unknown) => {
        if (text === failing) throw Object.assign(new Error('ContextFull'), { code: 'ContextFull' });
        engine.emit(`Fixed reply ${runId.split('-t').pop()}`, runId);
        return record(runId);
    });
    useOfflineStore.setState({ selected: 'small', phase: 'ready', loaded: 'small', messages: [{ id: 'u', role: 'user', text: 'a private chat line' }] });
    await useOfflineEvalStore.getState().start('small');
    return useOfflineEvalStore.getState().saved!;
}

/** Fixes what changes run to run (ids, clocks), so the file only changes when the runner's output does. */
function stable(value: unknown, runId: string): unknown {
    const text = JSON.stringify(value).split(runId).join('eval-fixture');
    return JSON.parse(text, (key, v) => {
        if (['timestamp', 'started_at', 'ended_at'].includes(key) && typeof v === 'string') return '2026-12-13T21:00:00.000Z';
        if (['elapsed_s', 'active_s', 'seconds'].includes(key) && typeof v === 'number') return 0;
        return v;
    });
}

describe('the offline eval export', () => {
    beforeAll(() => {
        evalTiming.pollMs = 10;
    });
    beforeEach(async () => {
        await AsyncStorage.clear();
    });
    afterEach(() => {
        mockNative = null;
    });

    it('matches the fixture the judge checks, in the shape util/judge_phone_eval.py takes in', async () => {
        const run = await finishedRun();
        const exported = stable(buildExport(run, TASKS, FACTS), run.run_id);
        if (process.env[REWRITE] === '1') writeFileSync(FIXTURE, `${JSON.stringify(exported, null, 2)}\n`);
        const fixture: unknown = JSON.parse(readFileSync(FIXTURE, 'utf8'));
        if (JSON.stringify(fixture) !== JSON.stringify(exported)) {
            throw new Error(`tests/fixtures/eval/phone_offline_export.json is stale. Rewrite it with ${REWRITE}=1 npx jest src/features/offline/eval/evalExport.test.ts, then run tests/unit/eval/test_phone_eval_export_fixture.py.`);
        }
        expect(exported).toMatchObject({
            format: 'gaia-phone-eval/1',
            complete: true,
            config: { agent_model: SMALL, harness: 'phone-offline' },
            task_set: { sha256: TASKS.sha256 },
            build: { number: '45', commit: FACTS.build.commit },
            device: { device_class: 'iphone16promax' },
            system_prompt: { sha256: systemPrompt(SMALL).sha256, tokens: systemPrompt(SMALL).tokens },
            engine: { pins: { engine: 'llama.cpp' }, settings: { context: 4096, temperature: 0, seed: 42 } },
        });
    });

    it('carries each turn’s measurements, an INFRA_ERROR with its error, and nothing from the person’s own chats', async () => {
        const run = await finishedRun();
        const exported = buildExport(run, TASKS, FACTS);
        expect(exported.scenarios.map((s) => s.scenario_id)).toEqual(TASKS.tasks.map((t) => t.id));
        const turn = exported.scenarios[0].turns[0];
        expect(turn).toMatchObject({
            user_message: TASKS.tasks[0].turns[0].user_message,
            agent_tools: [],
            performance: { tokens_per_second: 6, time_to_first_token: 2.5, input_tokens: 29, output_tokens: 108 },
            run: expect.objectContaining({ start: expect.objectContaining({ thermalState: 1 }) }),
        });
        expect(exported.scenarios[9]).toMatchObject({ status: 'INFRA_ERROR', error: 'ContextFull', attempts: [expect.objectContaining({ outcome: 'failed' }), expect.objectContaining({ outcome: 'failed' })] });
        expect(JSON.stringify(exported)).not.toContain('a private chat line');
        expect(Object.keys(exported.device).sort()).toEqual(['device_class', 'memory_bytes', 'model', 'model_name', 'os_version']);
    });

    it('names the file after the model, the device class and the day the run finished', () => {
        const run = { model: 'small', completed_at: '2026-12-13T22:05:00.000Z' } as SavedEvalRun;
        expect(exportFileName(run, 'iphone16promax')).toBe('offline-eval-qwen3.5-2b-q4-iphone16promax-2026-12-13.json');
        expect(deviceClassOf('iPhone 16 Pro Max')).toBe('iphone16promax');
        expect(deviceClassOf(null)).toBeNull();
    });

    it('names every figure the judge needs that the build or phone did not give, instead of inventing one', async () => {
        expect(missingFacts({ ...FACTS, build: { version: '0.1.0', number: null, commit: null }, device: { ...FACTS.device, device_class: null } })).toEqual([
            'build.number',
            'build.commit',
            'device.device_class',
        ]);
        expect(new ExportMissing(['build.commit']).fields).toEqual(['build.commit']);
    });

    it('refuses to share a run that is not complete', async () => {
        const run = { ...(await finishedRun()) };
        const results = { ...run.results };
        delete results[TASKS.tasks[0].id];
        await expect(shareEvalExport({ ...run, results }, TASKS)).rejects.toThrow(/not complete/);
    });
});
