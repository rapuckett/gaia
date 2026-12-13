// Copyright(C) 2026 Advanced Micro Devices, Inc. All rights reserved.
// SPDX-License-Identifier: MIT

import AsyncStorage from '@react-native-async-storage/async-storage';
import { useEffect, useState } from 'react';

import { SheetScope, UIProvider } from '@/ui';
import { downloadState, fakeOfflineEngine, READY_FOLDER, runRecord } from '@/test-support/fakeOfflineEngine';

import type { OfflineRunRecord, OfflineTelemetry } from '../../../../optional-modules/gaia-offline-engine';
import { OFFLINE_MODELS, type OfflineModelKey } from '../modelFiles';
import { offlineTaskSet } from '../offlineEvalTasks';
import { OFFLINE_SYSTEM_PROMPT } from '../offlineSystemPrompt.gen';
import { setGalleryOfflineEngine, useGalleryOfflineEngineSet, useOfflineStore } from '../offlineStore';
import { newRun, type EvalPauseReason, type EvalTaskResult, type SavedEvalRun } from './evalRun';
import { evalStorageKey, useOfflineEvalStore, type EvalError, type EvalPhase } from './evalRunner';
import { OfflineEvalScreen } from './OfflineEvalScreen';

export interface OfflineEvalScene {
    /** The model the picker is on; Small unless the scene says. */
    model?: OfflineModelKey;
    /** Tasks with a result, in the set's order. */
    done: number;
    /** Of those, how many ended INFRA_ERROR. */
    failed?: number;
    /** idle shows Before (or Done once every task has a result); running and paused show progress. */
    phase: EvalPhase;
    /** The turn running now, from 1. */
    turn?: number;
    pause?: EvalPauseReason;
    /** The task now running was cut short when GAIA left the screen. */
    interrupted?: boolean;
    /** The Offline chat has a model loaded. */
    chatOpen?: boolean;
    /** The selected model isn't downloaded. */
    notDownloaded?: boolean;
    telemetry?: Partial<OfflineTelemetry>;
    error?: EvalError;
}

const CHARGING: Partial<OfflineTelemetry> = { batteryState: 'charging', batteryLevel: 0.82, lowPower: false, thermalState: 1 };

/** `/dev/offline-eval?state=<name>`: the eval runner on the fake engine, one scene per state in Design's runner spec. */
export const OFFLINE_EVAL_SCENES: Record<string, OfflineEvalScene> = {
    before: { done: 0, phase: 'idle', telemetry: CHARGING },
    'before-chat-open': { done: 0, phase: 'idle', chatOpen: true, telemetry: CHARGING },
    'before-checks': { done: 0, phase: 'idle', telemetry: { batteryState: 'unplugged', batteryLevel: 0.64, lowPower: true } },
    'before-not-downloaded': { done: 0, phase: 'idle', notDownloaded: true, telemetry: CHARGING },
    'before-large': { model: 'large', done: 0, phase: 'idle', telemetry: CHARGING },
    resume: { done: 12, phase: 'idle', telemetry: CHARGING },
    starting: { done: 0, phase: 'starting', telemetry: CHARGING },
    running: { done: 7, phase: 'running', turn: 2, telemetry: CHARGING },
    'running-unplugged': { done: 7, phase: 'running', turn: 2, telemetry: { batteryState: 'unplugged', batteryLevel: 0.71 } },
    'paused-thermal': { done: 7, phase: 'paused', turn: 1, pause: 'thermal', telemetry: { ...CHARGING, thermalState: 2 } },
    'paused-battery': { done: 7, phase: 'paused', turn: 1, pause: 'battery', telemetry: { batteryState: 'unplugged', batteryLevel: 0.17 } },
    'paused-low-power': { done: 7, phase: 'paused', turn: 1, pause: 'lowPower', telemetry: { ...CHARGING, lowPower: true } },
    interrupted: { done: 7, phase: 'running', turn: 1, interrupted: true, telemetry: CHARGING },
    done: { done: 21, failed: 2, phase: 'idle', telemetry: CHARGING },
    'done-clean': { done: 21, phase: 'idle', telemetry: CHARGING },
    'error-load': { done: 0, phase: 'idle', error: { kind: 'load', reason: 'ModelLoadFailed' }, telemetry: CHARGING },
};

const REPLY = 'A short, fixed answer the fake engine gave for this turn.';
const FAILURES = ['ContextFull', 'crash during stream'];

function record(model: OfflineModelKey, runId: string, patch: Partial<OfflineRunRecord> = {}): OfflineRunRecord {
    const engineId = OFFLINE_MODELS[model].engineId;
    return runRecord(runId, {
        model: engineId,
        systemPrompt: { sha256: OFFLINE_SYSTEM_PROMPT.sha256, tokens: OFFLINE_SYSTEM_PROMPT.tokens[engineId] },
        ...(model === 'small' ? { decodeTokensPerSecond: 31.4, ttftSeconds: 0.6, totalSeconds: 9, loadSeconds: 2 } : {}),
        ...patch,
    });
}

/** A run with `done` tasks finished (the last `failed` of them INFRA_ERROR), as the runner saves it. */
export function sceneRun(model: OfflineModelKey, done: number, failed = 0): SavedEvalRun {
    const tasks = offlineTaskSet();
    const run = newRun('eval-gallery', tasks, model, new Date('2026-12-13T21:00:00Z'));
    const results: Record<string, EvalTaskResult> = {};
    const attempts: SavedEvalRun['attempts'] = {};
    tasks.tasks.slice(0, done).forEach((task, i) => {
        const infra = i >= done - failed;
        const turns = task.turns.map((turn, n) => ({ user_message: turn.user_message, agent_response: REPLY, run: record(model, `${run.run_id}-${task.id}-a1-t${n + 1}`) }));
        const error = FAILURES[(done - 1 - i) % FAILURES.length];
        results[task.id] = infra ? { status: 'INFRA_ERROR', turns: turns.slice(0, 1), elapsed_s: 12, error } : { status: 'UNJUDGED', turns, elapsed_s: 9 * turns.length };
        attempts[task.id] = infra
            ? [1, 2].map((attempt) => ({ attempt, started_at: '2026-12-13T21:10:00.000Z', ended_at: '2026-12-13T21:10:12.000Z', outcome: 'failed' as const, error, turns_done: 0 }))
            : [{ attempt: 1, started_at: '2026-12-13T21:00:00.000Z', ended_at: '2026-12-13T21:00:30.000Z', outcome: 'finished' as const, turns_done: turns.length }];
    });
    const active = Object.values(results).reduce((sum, r) => sum + r.elapsed_s, 0);
    return { ...run, results, attempts, active_s: active, completed_at: done === tasks.tasks.length ? '2026-12-13T22:05:00.000Z' : null };
}

/** Answers each turn after a moment, so a Start tapped in the gallery runs; Stop ends the turn at once, as the engine does. */
function autoAnswer(engine: ReturnType<typeof fakeOfflineEngine>, model: OfflineModelKey): () => void {
    const pending = new Map<string, { timer: ReturnType<typeof setTimeout>; resolve: (record: OfflineRunRecord) => void }>();
    engine.native.chat = ((runId: string) =>
        new Promise<OfflineRunRecord>((resolve) => {
            const timer = setTimeout(() => {
                pending.delete(runId);
                engine.emit(REPLY, runId);
                resolve(record(model, runId));
            }, 600);
            pending.set(runId, { timer, resolve });
        })) as typeof engine.native.chat;
    engine.native.stop = (() => {
        for (const [runId, turn] of pending) {
            clearTimeout(turn.timer);
            turn.resolve(record(model, runId, { stopped: true }));
        }
        pending.clear();
    }) as typeof engine.native.stop;
    return () => {
        pending.forEach((turn) => clearTimeout(turn.timer));
        pending.clear();
    };
}

const INITIAL_OFFLINE = useOfflineStore.getState();
const INITIAL_EVAL = useOfflineEvalStore.getState();

/** Seeds what only a run would bring, once the screen has mounted and read its saved run. */
function Script({ scene }: { scene: OfflineEvalScene }) {
    useEffect(() => {
        if (scene.error) useOfflineEvalStore.setState({ error: scene.error });
    }, [scene]);
    return null;
}

export function OfflineEvalSceneView({ scene }: { scene: OfflineEvalScene }) {
    const model = scene.model ?? 'small';
    const [fake] = useState(() => {
        const engine = fakeOfflineEngine(READY_FOLDER, {
            download: scene.notDownloaded && model === 'large' ? downloadState('none') : downloadState('ready'),
            smallDownload: scene.notDownloaded && model === 'small' ? downloadState('none', {}, 'small') : downloadState('ready', {}, 'small'),
        });
        const base = engine.native.telemetry();
        engine.native.telemetry = (() => ({ ...base, ...scene.telemetry })) as typeof engine.native.telemetry;
        return { engine, dispose: autoAnswer(engine, model) };
    });
    const [ready, setReady] = useState(false);
    const engineSet = useGalleryOfflineEngineSet();
    useEffect(() => {
        let live = true;
        const tasks = offlineTaskSet();
        const run = scene.done > 0 ? sceneRun(model, scene.done, scene.failed) : null;
        useOfflineStore.setState({ ...INITIAL_OFFLINE, enabled: true, hydrated: true, selected: model, phase: scene.chatOpen ? 'ready' : 'closed', loaded: scene.chatOpen ? model : null }, true);
        setGalleryOfflineEngine(fake.engine.native);
        const running = scene.phase !== 'idle';
        const task = run ? tasks.tasks[scene.done] : tasks.tasks[0];
        useOfflineEvalStore.setState(
            {
                ...INITIAL_EVAL,
                model,
                phase: scene.phase,
                saved: running ? (run ?? newRun('eval-gallery', tasks, model, new Date('2026-12-13T21:00:00Z'))) : null,
                live: running && scene.phase !== 'starting' ? { taskId: task.id, turn: scene.turn ?? 1 } : null,
                pause: scene.pause ? { reason: scene.pause, since: Date.now() - 3 * 60_000 } : null,
                lastRun: running && run ? record(model, 'eval-gallery-last') : null,
                interrupted: scene.interrupted ? { taskId: task.id } : null,
            },
            true,
        );
        // Before and Done read the saved run the way a launch does, so it goes where the runner keeps it.
        const key = evalStorageKey(model);
        void (run && !running ? AsyncStorage.setItem(key, JSON.stringify(run)) : AsyncStorage.removeItem(key)).then(() => {
            if (live) setReady(true);
        });
        return () => {
            live = false;
            // A run started from the scene ends first, while the fake engine can still end its turn.
            void useOfflineEvalStore.getState().stop();
            fake.dispose();
            setGalleryOfflineEngine(null);
            useOfflineStore.setState(INITIAL_OFFLINE, true);
            useOfflineEvalStore.setState(INITIAL_EVAL, true);
        };
    }, [fake, scene, model]);
    return (
        <UIProvider>
            <SheetScope>
                {ready && engineSet ? (
                    <>
                        <OfflineEvalScreen onBack={() => undefined} onChangeModel={() => undefined} />
                        <Script scene={scene} />
                    </>
                ) : null}
            </SheetScope>
        </UIProvider>
    );
}
