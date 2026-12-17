// Copyright(C) 2026 Advanced Micro Devices, Inc. All rights reserved.
// SPDX-License-Identifier: MIT

import AsyncStorage from '@react-native-async-storage/async-storage';
import { activateKeepAwakeAsync, deactivateKeepAwake } from 'expo-keep-awake';
import { AppState, type AppStateStatus } from 'react-native';

import { fakeOfflineEngine, runRecord } from '@/test-support/fakeOfflineEngine';

import type { OfflineRunRecord, OfflineSuspectedCrash, OfflineTelemetry } from '../../../../optional-modules/gaia-offline-engine';
import { systemPrompt } from '../engineConfig';
import { smallModelOffered } from '../modelFiles';
import { offlineTaskSet } from '../offlineEvalTasks';
import { useOfflineStore } from '../offlineStore';
import { EVAL_SMALL_SEED, type SavedEvalRun } from './evalRun';
import { evalStorageKey, evalTiming, useOfflineEvalStore } from './evalRunner';

let mockNative: ReturnType<typeof fakeOfflineEngine>['native'] | null = null;
jest.mock('../../../../optional-modules/gaia-offline-engine', () => ({ offlineEngine: () => mockNative }));
jest.mock('expo-keep-awake', () => ({ activateKeepAwakeAsync: jest.fn(async () => undefined), deactivateKeepAwake: jest.fn(async () => undefined) }));

const TASKS = offlineTaskSet();
const ALL_TURNS = TASKS.tasks.reduce((sum, task) => sum + task.turns.length, 0);
const INITIAL_OFFLINE = useOfflineStore.getState();
const INITIAL_EVAL = useOfflineEvalStore.getState();
const SMALL = 'qwen3.5-2b-q4' as const;
const msg = (task: number, turn: number) => TASKS.tasks[task].turns[turn].user_message;

interface Held {
    runId: string;
    text: string;
    resolve: (record: OfflineRunRecord) => void;
    reject: (error: Error) => void;
}

const smallRecord = (runId: string, patch: Partial<OfflineRunRecord> = {}) =>
    runRecord(runId, { model: SMALL, systemPrompt: { sha256: systemPrompt(SMALL).sha256, tokens: systemPrompt(SMALL).tokens }, ...patch });

/** The fake engine answering each turn at once, unless a test holds a message or makes it fail. */
function harness() {
    const engine = fakeOfflineEngine();
    mockNative = engine.native;
    let telemetry: OfflineTelemetry = { ...engine.native.telemetry(), batteryState: 'charging', batteryLevel: 0.9, thermalState: 1, lowPower: false };
    engine.native.telemetry.mockImplementation(() => telemetry);
    let hold: (text: string) => boolean = () => false;
    let fail: (text: string) => string | null = () => null;
    const held: Held[] = [];
    const answer = (turn: Held) => {
        const code = fail(turn.text);
        if (code) return turn.reject(Object.assign(new Error(code), { code }));
        engine.emit(`Reply: ${turn.text.slice(0, 12)}`, turn.runId);
        turn.resolve(smallRecord(turn.runId));
    };
    engine.native.chat.mockImplementation(
        (runId: string, text?: unknown) =>
            new Promise<OfflineRunRecord>((resolve, reject) => {
                const turn = { runId, text: String(text), resolve, reject };
                if (hold(turn.text)) held.push(turn);
                else answer(turn);
            }),
    );
    engine.native.stop.mockImplementation(() => {
        held.splice(0).forEach((turn) => turn.resolve(smallRecord(turn.runId, { stopped: true })));
        return undefined;
    });
    return {
        engine,
        held,
        setTelemetry(patch: Partial<OfflineTelemetry>) {
            telemetry = { ...telemetry, ...patch };
        },
        /** Holds the first send of `text` until the engine is stopped. */
        holdOnce(text: string) {
            let done = false;
            hold = (t) => {
                if (done || t !== text) return false;
                done = true;
                return true;
            };
        },
        failWhen(fn: (text: string) => string | null) {
            fail = fn;
        },
        sent: () => engine.native.chat.mock.calls.map((call) => String((call as unknown[])[1])),
    };
}

async function until(cond: () => boolean, what: string, ms = 10_000): Promise<void> {
    const start = Date.now();
    while (!cond()) {
        if (Date.now() - start > ms) throw new Error(`Timed out waiting for ${what}.`);
        await new Promise((resolve) => setTimeout(resolve, 5));
    }
}

const state = () => useOfflineEvalStore.getState();
const saved = () => state().saved as SavedEvalRun;

describe('the offline eval runner', () => {
    beforeAll(() => {
        evalTiming.pollMs = 10;
    });
    beforeEach(async () => {
        useOfflineStore.setState({ ...INITIAL_OFFLINE, selected: 'small' }, true);
        useOfflineEvalStore.setState(INITIAL_EVAL, true);
        await AsyncStorage.clear();
        jest.clearAllMocks();
    });
    afterEach(async () => {
        await state().stop();
        mockNative = null;
    });

    it('ends the open chat, then runs every task in a fresh conversation at temperature 0 with the shipped prompt and Small’s seed', async () => {
        const h = harness();
        // The developer path: the eval runs the Small model while the picker doesn't offer it.
        expect(smallModelOffered()).toBe(false);
        useOfflineStore.setState({ phase: 'ready', loaded: 'small', messages: [{ id: 'u', role: 'user', text: 'my own chat' }] });
        await state().start('small');

        expect(h.engine.native.close.mock.invocationCallOrder[0]).toBeLessThan(h.engine.native.load.mock.invocationCallOrder[0]);
        expect(h.engine.native.load).toHaveBeenCalledWith(expect.objectContaining({ model: SMALL, context: 4096, settings: { LLAMA_SEED: String(EVAL_SMALL_SEED) }, system: systemPrompt(SMALL) }));
        expect(h.engine.native.reset).toHaveBeenCalledTimes(TASKS.tasks.length);
        expect(h.sent()).toHaveLength(ALL_TURNS);
        expect(h.sent()[0]).toBe(msg(0, 0));
        TASKS.tasks.forEach((task) => expect(h.engine.native.chat).toHaveBeenCalledWith(expect.any(String), task.turns[0].user_message, { maxNew: task.max_new, temperature: 0 }));

        const run = saved();
        expect(run.completed_at).not.toBeNull();
        expect(Object.values(run.results).map((r) => r.status)).toEqual(TASKS.tasks.map(() => 'UNJUDGED'));
        expect(run.results[TASKS.tasks[0].id].turns[0]).toMatchObject({ user_message: msg(0, 0), agent_response: `Reply: ${msg(0, 0).slice(0, 12)}`, run: expect.objectContaining({ model: SMALL }) });
        expect(JSON.parse((await AsyncStorage.getItem(evalStorageKey('small')))!)).toEqual(run);
        // The chat's messages went with it, the model is unloaded again, and the screen was kept on only while running.
        expect(useOfflineStore.getState()).toMatchObject({ messages: [], phase: 'closed' });
        expect(activateKeepAwakeAsync).toHaveBeenCalledTimes(1);
        expect(deactivateKeepAwake).toHaveBeenCalledTimes(1);
        expect(state().phase).toBe('idle');
    });

    it('waits before a task while the phone is too warm, and goes on by itself once it cools', async () => {
        const h = harness();
        h.setTelemetry({ thermalState: 2 });
        const running = state().start('small');
        await until(() => state().pause?.reason === 'thermal', 'the thermal pause');
        expect(state().phase).toBe('paused');
        expect(h.sent()).toHaveLength(0);
        h.setTelemetry({ thermalState: 1 });
        await running;
        expect(saved().pauses).toEqual([expect.objectContaining({ task_id: TASKS.tasks[0].id, reason: 'thermal' })]);
        expect(saved().completed_at).not.toBeNull();
    });

    it('stops a turn that reaches critical heat, then reruns that task from turn 1 once the phone cools', async () => {
        const h = harness();
        h.holdOnce(msg(1, 1));
        const running = state().start('small');
        await until(() => h.held.length === 1, 'the held turn');
        h.setTelemetry({ thermalState: 3 });
        await until(() => state().pause?.reason === 'thermal', 'the thermal pause');
        expect(saved().attempts[TASKS.tasks[1].id]).toEqual([expect.objectContaining({ outcome: 'interrupted', reason: 'thermal', turns_done: 1 })]);
        h.setTelemetry({ thermalState: 1 });
        await running;
        const id = TASKS.tasks[1].id;
        expect(saved().attempts[id].map((a) => a.outcome)).toEqual(['interrupted', 'finished']);
        expect(saved().results[id]).toMatchObject({ status: 'UNJUDGED', turns: expect.any(Array) });
        expect(saved().results[id].turns).toHaveLength(TASKS.tasks[1].turns.length);
        expect(h.sent().filter((text) => text === msg(1, 0))).toHaveLength(2);
    });

    it('pauses on a low battery while unplugged and in Low Power Mode, naming each pause', async () => {
        const h = harness();
        h.setTelemetry({ batteryState: 'unplugged', batteryLevel: 0.15 });
        const running = state().start('small');
        await until(() => state().pause?.reason === 'battery', 'the battery pause');
        h.setTelemetry({ batteryState: 'charging', lowPower: true });
        await until(() => state().pause?.reason === 'lowPower', 'the Low Power pause');
        h.setTelemetry({ lowPower: false });
        await running;
        expect(saved().pauses.map((p) => p.reason)).toEqual(['battery', 'lowPower']);
    });

    it('ends a task INFRA_ERROR after two failed attempts and carries on; one failure alone is retried', async () => {
        const h = harness();
        let once = true;
        h.failWhen((text) => {
            if (text === msg(2, 1)) return 'ContextFull';
            if (text === msg(3, 1) && once) {
                once = false;
                return 'EngineBusy';
            }
            return null;
        });
        await state().start('small');
        const run = saved();
        expect(run.results[TASKS.tasks[2].id]).toMatchObject({ status: 'INFRA_ERROR', error: 'ContextFull' });
        expect(run.attempts[TASKS.tasks[2].id].map((a) => a.outcome)).toEqual(['failed', 'failed']);
        expect(run.results[TASKS.tasks[3].id].status).toBe('UNJUDGED');
        expect(run.attempts[TASKS.tasks[3].id].map((a) => a.outcome)).toEqual(['failed', 'finished']);
        expect(run.completed_at).not.toBeNull();
        expect(Object.keys(run.results)).toHaveLength(TASKS.tasks.length);
    });

    it('resumes after an app kill at the task that was cut off, from its turn 1, and never repeats a finished one', async () => {
        const h = harness();
        h.holdOnce(msg(3, 1));
        void state().start('small');
        await until(() => h.held.length === 1, 'the held turn');
        // What a kill leaves: the run as saved after the last turn, with the attempt still open.
        const killed = (await AsyncStorage.getItem(evalStorageKey('small')))!;
        expect(JSON.parse(killed).current).toMatchObject({ task_id: TASKS.tasks[3].id, turns: [expect.objectContaining({ user_message: msg(3, 0) })] });
        await state().stop();
        await AsyncStorage.setItem(evalStorageKey('small'), killed);
        useOfflineEvalStore.setState(INITIAL_EVAL, true);
        h.engine.native.chat.mockClear();

        await state().hydrate('small');
        expect(saved().current).toBeNull();
        expect(saved().attempts[TASKS.tasks[3].id]).toEqual([expect.objectContaining({ outcome: 'interrupted', reason: 'killed', turns_done: 1 })]);
        await state().start('small');
        expect(h.sent()[0]).toBe(msg(3, 0));
        expect(h.sent()).not.toContain(msg(2, 1));
        expect(saved().completed_at).not.toBeNull();
        expect(saved().run_id).toBe(JSON.parse(killed).run_id);
    });

    it('counts a crash the engine logged as a failed attempt when the run reopens', async () => {
        const h = harness();
        h.holdOnce(msg(0, 1));
        void state().start('small');
        await until(() => h.held.length === 1, 'the held turn');
        const killed = (await AsyncStorage.getItem(evalStorageKey('small')))!;
        await state().stop();
        await AsyncStorage.setItem(evalStorageKey('small'), killed);
        useOfflineEvalStore.setState(INITIAL_EVAL, true);
        const crash: OfflineSuspectedCrash = { step: 'stream', model: SMALL, startedAt: '2026-12-13T21:00:00Z' };
        h.engine.native.lastCrash.mockReturnValue(crash);
        await state().hydrate('small');
        expect(saved().attempts[TASKS.tasks[0].id]).toEqual([expect.objectContaining({ outcome: 'failed', error: 'crash during stream' })]);
    });

    it('Stop saves progress, and Resume carries on with the same run', async () => {
        const h = harness();
        h.holdOnce(msg(1, 0));
        void state().start('small');
        await until(() => h.held.length === 1, 'the held turn');
        await state().stop();
        expect(state().phase).toBe('idle');
        const stopped = saved();
        expect(Object.keys(stopped.results)).toEqual([TASKS.tasks[0].id]);
        expect(stopped.attempts[TASKS.tasks[1].id]).toEqual([expect.objectContaining({ outcome: 'interrupted', reason: 'stopped' })]);
        expect(stopped.current).toBeNull();
        await state().start('small');
        expect(saved()).toMatchObject({ run_id: stopped.run_id, completed_at: expect.any(String) });
        // Start over begins a new run.
        await state().start('small', true);
        expect(saved().run_id).not.toBe(stopped.run_id);
    });

    it('cuts the turn short when GAIA leaves the screen, says so, and reruns the task from turn 1 on return', async () => {
        const h = harness();
        let onChange: ((s: AppStateStatus) => void) | null = null;
        jest.spyOn(AppState, 'addEventListener').mockImplementation(((_: string, handler: (s: AppStateStatus) => void) => {
            onChange = handler;
            return { remove: jest.fn() };
        }) as unknown as typeof AppState.addEventListener);
        h.holdOnce(msg(0, 1));
        const running = state().start('small');
        await until(() => h.held.length === 1, 'the held turn');
        onChange!('background');
        await until(() => state().pause?.reason === 'background', 'the background pause');
        expect(state().interrupted).toEqual({ taskId: TASKS.tasks[0].id });
        onChange!('active');
        await running;
        expect(saved().attempts[TASKS.tasks[0].id].map((a) => [a.outcome, a.reason])).toEqual([
            ['interrupted', 'background'],
            ['finished', undefined],
        ]);
        expect(state().interrupted).toBeNull();
    });

    it('fails loudly when the model does not load, and sends nothing', async () => {
        const h = harness();
        h.engine.native.load.mockRejectedValueOnce(Object.assign(new Error('x'), { code: 'NoModel' }));
        await state().start('small');
        expect(state().error).toEqual({ kind: 'load', reason: 'NoModel' });
        expect(h.sent()).toHaveLength(0);
        expect(state().phase).toBe('idle');
    });
});
