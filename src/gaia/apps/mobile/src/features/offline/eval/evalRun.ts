// Copyright(C) 2026 Advanced Micro Devices, Inc. All rights reserved.
// SPDX-License-Identifier: MIT

import type { OfflineEngineSettings, OfflineRunRecord, OfflineTelemetry } from '../../../../optional-modules/gaia-offline-engine';
import { CHAT_CONTEXT, loadOptions, MAX_REPLY_TOKENS, systemPrompt, TEMPERATURE } from '../engineConfig';
import { OFFLINE_MODELS, type OfflineModelKey } from '../modelFiles';
import type { OfflineTask, OfflineTaskSet } from '../offlineEvalTasks';

/** The Small model's sampling seed for eval runs; greedy decoding ignores it, but the run records name it. */
export const EVAL_SMALL_SEED = 42;

/** A task that fails this many times (an engine error, ContextFull, a crash) is INFRA_ERROR. Interruptions don't count. */
export const MAX_FAILED_ATTEMPTS = 2;

/** Below this battery level, unplugged, the run pauses until the phone is plugged in. */
export const LOW_BATTERY = 0.2;

/** Rough seconds per turn until a run has measured its own: Large from Release's dry-run estimate (about 1.5 h for the set). */
export const ROUGH_TURN_SECONDS: Readonly<Record<OfflineModelKey, number>> = { small: 10, large: 85 };

export type EvalPauseReason = 'thermal' | 'battery' | 'lowPower' | 'background';

/** Why an attempt was cut short and runs again from turn 1. */
export type EvalInterruption = 'thermal' | 'background' | 'killed' | 'stopped';

export interface EvalTurn {
    user_message: string;
    /** What the model streamed; partial when the turn failed or was cut short. */
    agent_response: string;
    /** The engine's error name when the turn failed. */
    error?: string;
    /** The turn was cut short (heat, GAIA leaving the screen, Stop) and the task runs again. */
    stopped?: boolean;
    /** The engine's run record: timings, tokens, memory, heat and battery. Null when the turn never finished. */
    run: OfflineRunRecord | null;
}

export interface EvalAttempt {
    attempt: number;
    started_at: string;
    ended_at: string;
    outcome: 'finished' | 'failed' | 'interrupted';
    reason?: EvalInterruption;
    error?: string;
    turns_done: number;
}

export interface EvalPause {
    task_id: string;
    reason: EvalPauseReason;
    started_at: string;
    seconds: number;
}

export interface EvalTaskResult {
    status: 'UNJUDGED' | 'INFRA_ERROR';
    turns: EvalTurn[];
    elapsed_s: number;
    error?: string;
}

/** The attempt in progress, saved after each turn, so a kill leaves a record of how far it got. */
export interface EvalCurrent {
    task_id: string;
    attempt: number;
    started_at: string;
    turns: EvalTurn[];
}

/** One run, saved after every turn and every task. A run resumes only on the same task set, model and settings. */
export interface SavedEvalRun {
    version: 1;
    run_id: string;
    task_set_sha256: string;
    model: OfflineModelKey;
    /** The load and sampling settings the run uses; a change starts a new run. */
    settings_key: string;
    started_at: string;
    completed_at: string | null;
    /** Seconds spent running tasks, across every session of the run. Pauses aren't counted. */
    active_s: number;
    results: Record<string, EvalTaskResult>;
    attempts: Record<string, EvalAttempt[]>;
    pauses: EvalPause[];
    current: EvalCurrent | null;
}

/** The Small model's fixed seed; the Large one runs its measured settings unchanged. */
export function evalOverrides(key: OfflineModelKey): OfflineEngineSettings {
    return key === 'small' ? { LLAMA_SEED: String(EVAL_SMALL_SEED) } : {};
}

/** What the engine runs with, minus the folder: a saved run only resumes when this matches. */
export function evalSettings(key: OfflineModelKey) {
    const load = loadOptions(OFFLINE_MODELS[key], '', evalOverrides(key));
    return {
        context: CHAT_CONTEXT,
        temperature: TEMPERATURE,
        max_new: MAX_REPLY_TOKENS,
        load_settings: load.settings,
        system_prompt_sha256: systemPrompt(OFFLINE_MODELS[key].engineId).sha256,
    };
}

export function settingsKey(key: OfflineModelKey): string {
    return JSON.stringify(evalSettings(key));
}

export function newRun(runId: string, tasks: OfflineTaskSet, key: OfflineModelKey, now: Date): SavedEvalRun {
    return {
        version: 1,
        run_id: runId,
        task_set_sha256: tasks.sha256,
        model: key,
        settings_key: settingsKey(key),
        started_at: now.toISOString(),
        completed_at: null,
        active_s: 0,
        results: {},
        attempts: {},
        pauses: [],
        current: null,
    };
}

/** A saved run this build can carry on: same task set, model and settings. */
export function runMatches(run: SavedEvalRun | null, tasks: OfflineTaskSet, key: OfflineModelKey): run is SavedEvalRun {
    return !!run && run.version === 1 && run.task_set_sha256 === tasks.sha256 && run.model === key && run.settings_key === settingsKey(key);
}

export const doneCount = (run: SavedEvalRun) => Object.keys(run.results).length;

export const isComplete = (run: SavedEvalRun, tasks: OfflineTaskSet) => tasks.tasks.every((task) => run.results[task.id] !== undefined);

/** The next task without a result, in the set's order; null once every task has one. */
export function nextTask(run: SavedEvalRun, tasks: OfflineTaskSet): OfflineTask | null {
    return tasks.tasks.find((task) => run.results[task.id] === undefined) ?? null;
}

/**
 * Why the run must wait before a task or turn, or null to go on: GAIA off the screen, Low Power Mode, a low battery while
 * unplugged, or a phone at serious heat or worse. A battery iOS can't read (-1) never pauses.
 */
export function pauseReason(telemetry: OfflineTelemetry, foreground: boolean): EvalPauseReason | null {
    if (!foreground) return 'background';
    if (telemetry.lowPower) return 'lowPower';
    if (telemetry.batteryLevel >= 0 && telemetry.batteryLevel < LOW_BATTERY && telemetry.batteryState === 'unplugged') return 'battery';
    if (telemetry.thermalState >= 2) return 'thermal';
    return null;
}

/** Seconds left: the run's own average per turn once one has finished, else the model's rough figure. */
export function remainingSeconds(run: SavedEvalRun | null, tasks: OfflineTaskSet, key: OfflineModelKey): number {
    const finished = run ? Object.values(run.results).flatMap((r) => r.turns) : [];
    const timed = finished.filter((turn) => turn.run !== null);
    const perTurn = timed.length > 0 ? timed.reduce((sum, turn) => sum + (turn.run?.totalSeconds ?? 0), 0) / timed.length : ROUGH_TURN_SECONDS[key];
    const left = tasks.tasks.filter((task) => !run || run.results[task.id] === undefined).reduce((sum, task) => sum + task.turns.length, 0);
    return left * perTurn;
}
