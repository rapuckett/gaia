// Copyright(C) 2026 Advanced Micro Devices, Inc. All rights reserved.
// SPDX-License-Identifier: MIT

import { File, Paths } from 'expo-file-system';

import { shareFile } from '@/features/share/shareFile';

import type { OfflineRunRecord, OfflineSystemPromptStamp } from '../../../../optional-modules/gaia-offline-engine';
import { OFFLINE_MODELS } from '../modelFiles';
import type { OfflineTaskSet } from '../offlineEvalTasks';
import { buildInfo, deviceInfo, enginePins, type BuildInfo, type DeviceInfo, type EnginePins } from './buildInfo';
import { evalOverrides, evalSettings, isComplete, type EvalTurn, type SavedEvalRun } from './evalRun';

/** util/judge_phone_eval.py's FORMAT and HARNESS. */
export const EXPORT_FORMAT = 'gaia-phone-eval/1';
export const EXPORT_HARNESS = 'phone-offline';

export interface ExportFacts {
    build: BuildInfo;
    device: DeviceInfo;
    pins: EnginePins;
}

/** A figure the judge needs that this phone or build didn't give; the export names them instead of inventing values. */
export class ExportMissing extends Error {
    constructor(readonly fields: string[]) {
        super(`The eval export lacks ${fields.join(', ')}.`);
    }
}

/** The judge refuses an export without these (validate_export). */
export function missingFacts({ build, device }: ExportFacts): string[] {
    const missing: string[] = [];
    if (!build.number) missing.push('build.number');
    if (!build.commit) missing.push('build.commit');
    if (!device.model) missing.push('device.model');
    if (!device.os_version) missing.push('device.os_version');
    if (!device.device_class) missing.push('device.device_class');
    return missing;
}

/** The system prompt every turn ran with, from the run records; a run whose turns disagree can't name one. */
function systemPromptOf(run: SavedEvalRun): OfflineSystemPromptStamp {
    const stamps = Object.values(run.results)
        .flatMap((r) => r.turns)
        .flatMap((turn) => (turn.run ? [turn.run.systemPrompt] : []));
    const first = stamps[0];
    if (!first) throw new ExportMissing(['system_prompt']);
    if (stamps.some((s) => !s || s.sha256 !== first.sha256 || s.tokens !== first.tokens)) {
        throw new Error('The run records disagree on the system prompt (or a turn ran without one), so the export cannot name one.');
    }
    return first;
}

const performance = (run: OfflineRunRecord | null) =>
    run ? { tokens_per_second: run.decodeTokensPerSecond, time_to_first_token: run.ttftSeconds, input_tokens: run.promptTokens, output_tokens: run.generated } : null;

const exportTurn = (turn: EvalTurn) => ({
    user_message: turn.user_message,
    agent_response: turn.agent_response,
    agent_tools: [],
    performance: performance(turn.run),
    ...(turn.error ? { error: turn.error } : {}),
    run: turn.run,
});

/**
 * The run as "gaia-phone-eval/1", the unjudged scorecard util/judge_phone_eval.py takes in. It holds the fixed task prompts,
 * the replies and their measurements, the device model and OS, and the build and engine: never a chat of the person's.
 */
export function buildExport(run: SavedEvalRun, tasks: OfflineTaskSet, facts: ExportFacts) {
    const model = OFFLINE_MODELS[run.model];
    const { context, temperature, max_new, load_settings } = evalSettings(run.model);
    const prompt = systemPromptOf(run);
    const seed = evalOverrides(run.model).LLAMA_SEED;
    return {
        format: EXPORT_FORMAT,
        run_id: run.run_id,
        timestamp: run.completed_at ?? new Date().toISOString(),
        complete: isComplete(run, tasks),
        config: { agent_model: model.engineId, harness: EXPORT_HARNESS, model: '' },
        task_set: { version: tasks.version, sha256: tasks.sha256 },
        device: facts.device,
        build: facts.build,
        engine: {
            pins: facts.pins,
            model_key: run.model,
            model_folder: model.folder,
            settings: { context, temperature, max_new, ...(seed ? { seed: Number(seed) } : {}), load_settings },
        },
        system_prompt: { sha256: prompt.sha256, tokens: prompt.tokens },
        started_at: run.started_at,
        active_s: run.active_s,
        scenarios: tasks.tasks.flatMap((task) => {
            const result = run.results[task.id];
            if (!result) return [];
            return [
                {
                    scenario_id: task.id,
                    category: task.category,
                    source_scenario: task.source_scenario,
                    trimmed: task.trimmed,
                    status: result.status,
                    elapsed_s: result.elapsed_s,
                    ...(result.error ? { error: result.error } : {}),
                    turns: result.turns.map(exportTurn),
                    pauses: run.pauses.filter((p) => p.task_id === task.id),
                    attempts: run.attempts[task.id] ?? [],
                },
            ];
        }),
    };
}

export type EvalExport = ReturnType<typeof buildExport>;

/** offline-eval-<model>-<device>-<date>.json, the date the run finished (UTC). */
export function exportFileName(run: SavedEvalRun, deviceClass: string): string {
    const date = (run.completed_at ?? new Date().toISOString()).slice(0, 10);
    return `offline-eval-${OFFLINE_MODELS[run.model].engineId}-${deviceClass}-${date}.json`;
}

/** Writes the finished run's export and opens the share sheet; the file is deleted once the sheet closes. */
export async function shareEvalExport(run: SavedEvalRun, tasks: OfflineTaskSet): Promise<void> {
    if (!isComplete(run, tasks)) throw new Error('The eval run is not complete; the judge refuses an incomplete export. Resume it first.');
    const facts: ExportFacts = { build: buildInfo(), device: deviceInfo(), pins: enginePins(run.model) };
    const missing = missingFacts(facts);
    if (missing.length > 0) throw new ExportMissing(missing);
    const body = JSON.stringify(buildExport(run, tasks, facts), null, 2);
    const file = new File(Paths.cache, exportFileName(run, facts.device.device_class!));
    if (file.exists) file.delete();
    file.create();
    try {
        file.write(body);
        await shareFile(file.uri, { mimeType: 'application/json' });
    } finally {
        if (file.exists) file.delete();
    }
}
