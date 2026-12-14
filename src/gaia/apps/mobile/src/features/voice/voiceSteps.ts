// Copyright(C) 2026 Advanced Micro Devices, Inc. All rights reserved.
// SPDX-License-Identifier: MIT

import { logVoiceStep } from '../../../modules/gaia-speech';

import { diagLine } from '@/features/diagnostics/diagLog';

/** A value a step line may carry: names, counts and timings only, never audio, transcripts or tokens. */
export type StepField = string | number | boolean | null;

/** How long each native call in a mic or voice tap may take before it counts as hung. */
export const STEP_TIMEOUT_MS = {
    /** Every language the phone knows: the slowest read, on iOS one recognizer per language. */
    languages: 20_000,
    recognitionAvailability: 10_000,
    micStatus: 5_000,
    /** The system prompts wait on the person. */
    requestPermissions: 120_000,
    listen: 15_000,
} as const;

export type TimedStep = keyof typeof STEP_TIMEOUT_MS;

/** A native call in a mic or voice tap that never answered; `step` names it. */
export class VoiceStepTimeout extends Error {
    constructor(
        readonly step: TimedStep,
        readonly ms: number,
    ) {
        super(`The phone's ${step} didn't answer in ${Math.round(ms / 1000)} s.`);
        this.name = 'VoiceStepTimeout';
    }
}

/** The tap reached code that needs the phone's speech module, and this build has none. */
export class VoiceNotInBuild extends Error {
    constructor() {
        super("This build of the GAIA app has no on-device speech module.");
        this.name = 'VoiceNotInBuild';
    }
}

const RECENT = 50;
const recent: string[] = [];

/** One `GAIA_VOICE_STEP <step> <phase> <json>` line in the phone's log, so a device run shows where a tap stopped. */
export function voiceStep(step: string, phase: string, fields: Record<string, StepField> = {}): void {
    const line = `${step} ${phase} ${JSON.stringify(fields)}`;
    recent.push(line);
    if (recent.length > RECENT) recent.shift();
    logVoiceStep(line);
    diagLine('GAIA_VOICE_STEP', line);
}

/** The latest step lines, oldest first. */
export function recentVoiceSteps(): readonly string[] {
    return [...recent];
}

/** `promise`, or a VoiceStepTimeout once its step has had its time; logs how the step ended and how long it took. */
export function timedStep<T>(step: TimedStep, promise: Promise<T>, fields: Record<string, StepField> = {}): Promise<T> {
    const ms = STEP_TIMEOUT_MS[step];
    const started = Date.now();
    voiceStep(step, 'start', fields);
    return new Promise<T>((resolve, reject) => {
        const timer = setTimeout(() => {
            voiceStep(step, 'timeout', { ...fields, ms });
            reject(new VoiceStepTimeout(step, ms));
        }, ms);
        promise.then(
            (value) => {
                clearTimeout(timer);
                voiceStep(step, 'done', { ...fields, ms: Date.now() - started });
                resolve(value);
            },
            (err: unknown) => {
                clearTimeout(timer);
                voiceStep(step, 'failed', { ...fields, ms: Date.now() - started, error: err instanceof Error ? err.name : typeof err });
                reject(err);
            },
        );
    });
}
