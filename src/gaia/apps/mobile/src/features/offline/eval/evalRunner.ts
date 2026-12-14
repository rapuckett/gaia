// Copyright(C) 2026 Advanced Micro Devices, Inc. All rights reserved.
// SPDX-License-Identifier: MIT

import AsyncStorage from '@react-native-async-storage/async-storage';
import { activateKeepAwakeAsync, deactivateKeepAwake } from 'expo-keep-awake';
import { AppState } from 'react-native';
import { create } from 'zustand';

import type { OfflineEngineNative, OfflineRunRecord } from '../../../../optional-modules/gaia-offline-engine';
import { TEMPERATURE } from '../engineConfig';
import { OFFLINE_MODELS, type OfflineModelKey } from '../modelFiles';
import { offlineTaskSet, type OfflineTask, type OfflineTaskSet } from '../offlineEvalTasks';
import { offlineNative, useOfflineStore } from '../offlineStore';
import {
    evalOverrides,
    MAX_FAILED_ATTEMPTS,
    newRun,
    nextTask,
    pauseReason,
    runMatches,
    type EvalAttempt,
    type EvalInterruption,
    type EvalPauseReason,
    type EvalTurn,
    type SavedEvalRun,
} from './evalRun';

/** Where a model's run is saved on this phone, one per model. */
export const evalStorageKey = (key: OfflineModelKey) => `gaia.mobile.offlineEval.run.${key}`;
const AWAKE_TAG = 'gaia-offline-eval';

/** How often a pause looks again, and how often a running turn checks the heat. Tests shorten it. */
export const evalTiming = { pollMs: 5000 };

/** idle: no run going (a saved one may wait to resume or share); starting: loading the model. */
export type EvalPhase = 'idle' | 'starting' | 'running' | 'paused' | 'stopping';

/** load: the model didn't load (the store's reason, or null when it didn't fit); failed: the run stopped on an error. */
export type EvalError = { kind: 'load'; reason: string | null } | { kind: 'failed'; reason: string };

interface EvalState {
    /** The model `saved` was read for; null until the first read. */
    model: OfflineModelKey | null;
    /** The saved run for that model, when it matches this build's task set and settings. */
    saved: SavedEvalRun | null;
    phase: EvalPhase;
    pause: { reason: EvalPauseReason; since: number } | null;
    /** The task and turn (from 1) running now. */
    live: { taskId: string; turn: number } | null;
    lastRun: OfflineRunRecord | null;
    /** A task cut short when GAIA left the screen; cleared once that task ends. */
    interrupted: { taskId: string } | null;
    error: EvalError | null;
    /** Reads the model's saved run; an attempt still open in it was cut off by an app kill (or a crash) and is closed out. */
    hydrate(key: OfflineModelKey): Promise<void>;
    /** Ends any open offline chat, loads the model with the eval's settings and runs every unfinished task. `fresh` starts over. */
    start(key: OfflineModelKey, fresh?: boolean): Promise<void>;
    /** Stops at once; the task running now runs again from turn 1 on resume. */
    stop(): Promise<void>;
}

function reason(error: unknown): string {
    if (error && typeof error === 'object' && 'code' in error && typeof error.code === 'string' && error.code) return error.code;
    return error instanceof Error ? error.message : String(error);
}

const iso = (ms: number) => new Date(ms).toISOString();
const round1 = (n: number) => Math.round(n * 10) / 10;

interface Session {
    cancelled: boolean;
    foreground: boolean;
    /** Set while a task's attempt is open, so leaving the screen cuts it short. */
    attemptTask: string | null;
    turnRunning: boolean;
    interrupt: EvalInterruption | null;
    /** A heat check that failed mid-turn; the attempt fails with it. */
    failure: string | null;
    pausedMs: number;
    wake: (() => void) | null;
    done: Promise<void>;
}

let session: Session | null = null;

let nextId = 0;
const runIdNow = () => `eval-${Date.now().toString(36)}-${(nextId++).toString(36)}`;

export const useOfflineEvalStore = create<EvalState>((set, get) => {
    const save = async (run: SavedEvalRun): Promise<void> => {
        set({ saved: run });
        await AsyncStorage.setItem(evalStorageKey(run.model), JSON.stringify(run));
    };
    const update = (fn: (run: SavedEvalRun) => SavedEvalRun) => {
        const run = get().saved;
        if (!run) throw new Error('The eval run went missing mid-run.');
        return save(fn(run));
    };

    const nap = (s: Session) =>
        new Promise<void>((resolve) => {
            const done = () => {
                clearTimeout(timer);
                s.wake = null;
                resolve();
            };
            const timer = setTimeout(done, evalTiming.pollMs);
            s.wake = done;
        });

    /** Waits while a condition holds, saving each pause with its reason and length; false once the run is stopped. */
    const waitUntilClear = async (s: Session, native: OfflineEngineNative, taskId: string): Promise<boolean> => {
        type Open = { reason: EvalPauseReason; since: number };
        const open: { pause: Open | null } = { pause: null };
        const closePause = async () => {
            const done = open.pause;
            if (!done) return;
            open.pause = null;
            const ms = Date.now() - done.since;
            s.pausedMs += ms;
            await update((run) => ({ ...run, pauses: [...run.pauses, { task_id: taskId, reason: done.reason, started_at: iso(done.since), seconds: round1(ms / 1000) }] }));
        };
        for (;;) {
            if (s.cancelled) {
                await closePause();
                return false;
            }
            const why = pauseReason(native.telemetry(), s.foreground);
            if (why === null) {
                await closePause();
                set({ phase: 'running', pause: null });
                return true;
            }
            if (open.pause?.reason !== why) {
                await closePause();
                const pause = { reason: why, since: Date.now() };
                open.pause = pause;
                set({ phase: 'paused', pause });
            }
            await nap(s);
        }
    };

    /** One try at a task from turn 1, in a fresh conversation; saves the attempt, and the result once the task has one. */
    const runAttempt = async (s: Session, native: OfflineEngineNative, task: OfflineTask): Promise<EvalAttempt['outcome']> => {
        const run = get().saved!;
        const attemptNo = (run.attempts[task.id]?.length ?? 0) + 1;
        const started = Date.now();
        const pausedBefore = s.pausedMs;
        const turns: EvalTurn[] = [];
        s.interrupt = null;
        s.failure = null;
        s.attemptTask = task.id;
        await update((r) => ({ ...r, current: { task_id: task.id, attempt: attemptNo, started_at: iso(started), turns: [] } }));

        const end = async (outcome: EvalAttempt['outcome'], detail: { reason?: EvalInterruption; error?: string } = {}) => {
            s.attemptTask = null;
            const ended = Date.now();
            const elapsed = round1((ended - started - (s.pausedMs - pausedBefore)) / 1000);
            const attempt: EvalAttempt = { attempt: attemptNo, started_at: iso(started), ended_at: iso(ended), outcome, ...detail, turns_done: turns.filter((t) => t.run && !t.error && !t.stopped).length };
            await update((r) => {
                const attempts = { ...r.attempts, [task.id]: [...(r.attempts[task.id] ?? []), attempt] };
                const results = { ...r.results };
                if (outcome === 'finished') results[task.id] = { status: 'UNJUDGED', turns, elapsed_s: elapsed };
                else if (outcome === 'failed' && attempts[task.id].filter((a) => a.outcome === 'failed').length >= MAX_FAILED_ATTEMPTS) {
                    results[task.id] = { status: 'INFRA_ERROR', turns, elapsed_s: elapsed, error: detail.error ?? 'unknown' };
                }
                return { ...r, attempts, results, current: null, active_s: round1(r.active_s + elapsed) };
            });
            if (outcome !== 'interrupted') set({ interrupted: null });
            return outcome;
        };

        try {
            await native.reset();
        } catch (error) {
            return end('failed', { error: reason(error) });
        }
        for (let i = 0; i < task.turns.length; i++) {
            if (i > 0 && !(await waitUntilClear(s, native, task.id))) return end('interrupted', { reason: 'stopped' });
            if (s.interrupt) return end('interrupted', { reason: s.interrupt });
            set({ live: { taskId: task.id, turn: i + 1 } });
            const { user_message } = task.turns[i];
            const runId = `${run.run_id}-${task.id}-a${attemptNo}-t${i + 1}`;
            let text = '';
            const pieces = native.addListener('onPiece', (event) => {
                if (event.runId === runId) text += event.text;
            });
            // Critical heat mid-turn stops the turn; the task runs again from turn 1 once the phone cools.
            const watchdog = setInterval(() => {
                if (s.interrupt || s.failure) return;
                try {
                    if (native.telemetry().thermalState >= 3) {
                        s.interrupt = 'thermal';
                        native.stop();
                    }
                } catch (error) {
                    s.failure = reason(error);
                    native.stop();
                }
            }, evalTiming.pollMs);
            s.turnRunning = true;
            let record: OfflineRunRecord;
            try {
                record = await native.chat(runId, user_message, { maxNew: task.max_new, temperature: TEMPERATURE });
            } catch (error) {
                turns.push({ user_message, agent_response: text, error: reason(error), run: null });
                return end(s.cancelled ? 'interrupted' : 'failed', s.cancelled ? { reason: 'stopped' } : { error: reason(error) });
            } finally {
                pieces.remove();
                clearInterval(watchdog);
                s.turnRunning = false;
            }
            if (s.cancelled || s.interrupt) {
                turns.push({ user_message, agent_response: text, stopped: true, run: record });
                return end('interrupted', { reason: s.cancelled ? 'stopped' : (s.interrupt ?? 'stopped') });
            }
            const error = s.failure ?? (!record.ok ? (record.error ?? 'failed') : record.stopped ? 'stopped' : null);
            turns.push({ user_message, agent_response: text, ...(error ? { error } : {}), run: record });
            set({ lastRun: record });
            if (error) return end('failed', { error });
            await update((r) => ({ ...r, current: r.current ? { ...r.current, turns: [...turns] } : null }));
        }
        return end('finished');
    };

    const runLoop = async (s: Session, native: OfflineEngineNative, tasks: OfflineTaskSet): Promise<void> => {
        for (;;) {
            const task = nextTask(get().saved!, tasks);
            if (!task) break;
            if (!(await waitUntilClear(s, native, task.id))) return;
            set({ live: { taskId: task.id, turn: 1 } });
            await runAttempt(s, native, task);
            if (s.cancelled) return;
        }
        await update((r) => ({ ...r, completed_at: new Date().toISOString() }));
    };

    return {
        model: null,
        saved: null,
        phase: 'idle',
        pause: null,
        live: null,
        lastRun: null,
        interrupted: null,
        error: null,

        hydrate: async (key) => {
            if (session) return;
            set({ error: null });
            try {
                const tasks = offlineTaskSet();
                const raw = await AsyncStorage.getItem(evalStorageKey(key));
                const parsed = raw ? (JSON.parse(raw) as SavedEvalRun) : null;
                const run = runMatches(parsed, tasks, key) ? parsed : null;
                set({ model: key, saved: run, lastRun: null, interrupted: null });
                if (!run?.current) return;
                // The app ended mid-attempt: a crash the engine logged counts as a failed attempt; any other end only interrupts.
                const crash = offlineNative().lastCrash();
                const crashed = crash !== null && (crash.model === null || crash.model === OFFLINE_MODELS[key].engineId);
                const { current } = run;
                const now = new Date().toISOString();
                const attempt: EvalAttempt = {
                    attempt: current.attempt,
                    started_at: current.started_at,
                    ended_at: now,
                    outcome: crashed ? 'failed' : 'interrupted',
                    ...(crashed ? { error: `crash during ${crash.step}` } : { reason: 'killed' as const }),
                    turns_done: current.turns.length,
                };
                const attempts = { ...run.attempts, [current.task_id]: [...(run.attempts[current.task_id] ?? []), attempt] };
                const results = { ...run.results };
                if (crashed && attempts[current.task_id].filter((a) => a.outcome === 'failed').length >= MAX_FAILED_ATTEMPTS) {
                    results[current.task_id] = { status: 'INFRA_ERROR', turns: current.turns, elapsed_s: 0, error: attempt.error ?? 'crash' };
                }
                await save({ ...run, attempts, results, current: null });
            } catch (error) {
                set({ error: { kind: 'failed', reason: reason(error) } });
            }
        },

        start: async (key, fresh = false) => {
            if (session) return;
            let tasks: OfflineTaskSet;
            try {
                tasks = offlineTaskSet();
            } catch (error) {
                set({ error: { kind: 'failed', reason: reason(error) } });
                return;
            }
            const saved = get().saved;
            const run = !fresh && runMatches(saved, tasks, key) ? saved : newRun(runIdNow(), tasks, key, new Date());
            const s: Session = { cancelled: false, foreground: AppState.currentState !== 'background', attemptTask: null, turnRunning: false, interrupt: null, failure: null, pausedMs: 0, wake: null, done: Promise.resolve() };
            session = s;
            set({ model: key, phase: 'starting', error: null, pause: null, live: null, interrupted: null });
            const appState = AppState.addEventListener('change', (state) => {
                s.foreground = state !== 'background';
                if (!s.foreground && s.attemptTask && !s.interrupt) {
                    s.interrupt = 'background';
                    set({ interrupted: { taskId: s.attemptTask } });
                    if (s.turnRunning) offlineNative().stop();
                }
                if (s.foreground) s.wake?.();
            });
            activateKeepAwakeAsync(AWAKE_TAG).catch((error: unknown) => set({ error: { kind: 'failed', reason: `The screen can't be kept on: ${reason(error)}` } }));
            s.done = (async () => {
                try {
                    await save(run);
                    const store = useOfflineStore.getState;
                    // One conversation at a time: the open offline chat ends, and its messages go with it.
                    await store().close();
                    await store().load(evalOverrides(key), key);
                    if (store().phase !== 'ready' || store().loaded !== key) {
                        set({ error: { kind: 'load', reason: store().error } });
                        return;
                    }
                    if (s.cancelled) return;
                    set({ phase: 'running' });
                    await runLoop(s, offlineNative(), tasks);
                } catch (error) {
                    set({ error: { kind: 'failed', reason: reason(error) } });
                } finally {
                    appState.remove();
                    deactivateKeepAwake(AWAKE_TAG).catch((error: unknown) => console.warn('[offline eval] could not release the screen', error));
                    await useOfflineStore.getState().close();
                    session = null;
                    set({ phase: 'idle', pause: null, live: null });
                }
            })();
            await s.done;
        },

        stop: async () => {
            const s = session;
            if (!s) return;
            s.cancelled = true;
            set({ phase: 'stopping' });
            if (s.turnRunning) offlineNative().stop();
            s.wake?.();
            await s.done;
        },
    };
});
