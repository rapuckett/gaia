// Copyright(C) 2026 Advanced Micro Devices, Inc. All rights reserved.
// SPDX-License-Identifier: MIT

import { createHash } from 'node:crypto';
import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';

import { MAX_REPLY_TOKENS } from './engineConfig';
import { offlineTaskSet } from './offlineEvalTasks';
import { OFFLINE_TASK_FILE, OFFLINE_TASK_SET_SHA256 } from './offlineTasks.gen';

const CANONICAL = resolve(__dirname, '../../../../../../../eval/phone/offline_tasks.json');
const REGENERATE = 'Run `python util/gen_offline_eval_tasks.py` from the repo root and commit the result.';

describe('the bundled offline eval task set', () => {
    const raw = readFileSync(CANONICAL);

    it("is pinned to the canonical file's sha256, the value exports carry and the judge checks", () => {
        const sha256 = createHash('sha256').update(raw).digest('hex');
        if (OFFLINE_TASK_SET_SHA256 !== sha256) throw new Error(`offlineTasks.gen.ts is stale (eval/phone/offline_tasks.json is ${sha256}). ${REGENERATE}`);
        expect(offlineTaskSet().sha256).toBe(sha256);
    });

    it('holds the same tasks as the canonical file, turn for turn', () => {
        expect(OFFLINE_TASK_FILE).toEqual(JSON.parse(raw.toString('utf8')));
    });

    it('gives the runner every task with a unique offline_ id, literal turns and a reply limit the engine allows', () => {
        const { tasks, version } = offlineTaskSet();
        expect(version).toBe(OFFLINE_TASK_FILE.version);
        expect(tasks).toHaveLength(21);
        expect(new Set(tasks.map((t) => t.id)).size).toBe(tasks.length);
        for (const task of tasks) {
            expect(task.id).toMatch(/^offline_[a-z0-9_]+$/);
            expect(task.max_new).toBeGreaterThan(0);
            expect(task.max_new).toBeLessThanOrEqual(MAX_REPLY_TOKENS);
            for (const turn of task.turns) expect(turn.user_message.trim()).not.toBe('');
        }
    });

    it('marks the trimmed task, with its reason, so nobody compares it with the PC version', () => {
        const trimmed = offlineTaskSet().tasks.filter((t) => t.trimmed);
        expect(trimmed.map((t) => t.id)).toEqual(['offline_false_premise_pushback']);
        for (const task of trimmed) expect(task.trimmed_reason).toMatch(/4096-token/);
    });

    it('says so when a build left the task set out', () => {
        jest.isolateModules(() => {
            jest.doMock('./offlineTasks.gen', () => ({}));
            // eslint-disable-next-line @typescript-eslint/no-require-imports
            const { offlineTaskSet: stripped } = require('./offlineEvalTasks') as typeof import('./offlineEvalTasks');
            expect(() => stripped()).toThrow(/only builds made with GAIA_OFFLINE_ENGINE=1 bundle them/);
        });
    });
});
