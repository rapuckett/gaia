// Copyright(C) 2026 Advanced Micro Devices, Inc. All rights reserved.
// SPDX-License-Identifier: MIT

/** A stage list's ticks, as the phone reads them from the shared logic. */

import { describe, expect, it } from 'vitest';
import { tEn } from '../../i18n/translator';
import type { AgentStep, Message, StageStatus, StreamEvent } from '../../types';
import { stagedRows } from '../agentActivity.core';
import { finishedPlan, livePlan } from '../sessionFocus.core';
import { agentEventToStep } from '../streamSteps.core';

const STAGES = ['Get the price', 'Check signals', 'Summarize'];
const ids = { current: 0 };
const plan = (marks: StageStatus[]) =>
    agentEventToStep({ type: 'plan', steps: STAGES, step_narrations: STAGES, stage_statuses: marks } as StreamEvent, ids, tEn)!;
const call = (over: Partial<AgentStep> = {}): AgentStep => ({
    id: ++ids.current, type: 'tool', tool: 'search_web', label: '', timestamp: 0, success: true, result: 'ok', active: false, ...over,
});
const unfinished = { success: undefined, result: undefined };

const marks = (steps: AgentStep[], running: boolean, stoppedShort = false) =>
    stagedRows(steps, running, stoppedShort).filter((r) => r.type === 'plan').map((r) => r.planStatuses);

const ticked = () => [plan(['in_progress', 'pending', 'pending']), call(), plan(['completed', 'in_progress', 'pending'])];

describe('plan ticks', () => {
    it('ticks a completed stage and shows the next one running, in one checklist', () => {
        expect(marks([...ticked(), call({ ...unfinished, active: true })], true)).toEqual([['done', 'running', 'pending']]);
        expect(livePlan(ticked())?.statuses).toEqual(['done', 'running', 'pending']);
    });

    it('leaves the stage a turn stopped on stopped', () => {
        const steps = [...ticked(), call(unfinished)];
        expect(marks(steps, false)).toEqual([['done', 'stopped', 'pending']]);
        expect(marks(ticked(), false, true)).toEqual([['done', 'stopped', 'pending']]);
    });

    it('marks a stage that hit an error failed', () => {
        const error: AgentStep = { id: ++ids.current, type: 'error', label: '', timestamp: 0, success: false };
        expect(marks([...ticked(), error], false)).toEqual([['done', 'failed', 'pending']]);
    });

    it('closes every stage of a list posted once and never ticked, once answered', () => {
        expect(marks([plan(['in_progress', 'pending', 'pending']), call()], false)).toEqual([['done', 'done', 'done']]);
    });

    it('reads a saved chat the same way', () => {
        const reply = { id: 1, role: 'assistant', content: 'Answer.', agentSteps: [...ticked(), call()] } as Message;
        expect(finishedPlan([reply])?.statuses).toEqual(['done', 'done', 'pending']);
        expect(finishedPlan([{ ...reply, stopState: 'stopped' }])?.statuses).toEqual(['done', 'stopped', 'pending']);
    });
});
