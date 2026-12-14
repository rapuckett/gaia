// Copyright(C) 2026 Advanced Micro Devices, Inc. All rights reserved.
// SPDX-License-Identifier: MIT

import { startFailureText } from './voiceFailure';
import { recentVoiceSteps, STEP_TIMEOUT_MS, timedStep, VoiceNotInBuild, VoiceStepTimeout } from './voiceSteps';

describe('timedStep', () => {
    afterEach(() => jest.useRealTimers());

    it('passes the answer through and logs the step with its time', async () => {
        await expect(timedStep('recognitionAvailability', Promise.resolve({ ok: true }), { tag: 'en-US' })).resolves.toEqual({ ok: true });
        expect(recentVoiceSteps().slice(-2)).toEqual([
            'recognitionAvailability start {"tag":"en-US"}',
            expect.stringMatching(/^recognitionAvailability done \{"tag":"en-US","ms":\d+\}$/),
        ]);
    });

    it("a call that never answers becomes a timeout naming the step", async () => {
        jest.useFakeTimers();
        const hung = timedStep('languages', new Promise<never>(() => undefined));
        jest.advanceTimersByTime(STEP_TIMEOUT_MS.languages);
        await expect(hung).rejects.toBeInstanceOf(VoiceStepTimeout);
        await expect(hung).rejects.toMatchObject({ step: 'languages', ms: STEP_TIMEOUT_MS.languages });
        expect(recentVoiceSteps().at(-1)).toBe(`languages timeout {"ms":${STEP_TIMEOUT_MS.languages}}`);
    });

    it("a failure keeps its error and logs only the error's name, never its message", async () => {
        await expect(timedStep('listen', Promise.reject(new TypeError('heard: my bank PIN is 1234')))).rejects.toThrow(TypeError);
        const line = recentVoiceSteps().at(-1)!;
        expect(line).toMatch(/^listen failed \{"ms":\d+,"error":"TypeError"\}$/);
        expect(line).not.toMatch(/PIN|1234/);
    });
});

describe('startFailureText', () => {
    it('tells a missing module, a hang and anything else apart, offering Try again only where it can help', () => {
        expect(startFailureText(new VoiceNotInBuild(), 'dictation')).toMatchObject({ title: 'mobileApp.voice.notInBuild.title', retry: false });
        expect(startFailureText(new VoiceStepTimeout('listen', 15_000), 'voiceMode')).toMatchObject({
            title: 'mobileApp.voice.timeout.title',
            detail: "The phone's listen didn't answer in 15 s.",
            retry: true,
        });
        expect(startFailureText(new Error('boom'), 'voiceMode')).toMatchObject({ title: 'mobileApp.voice.startFailed.title', detail: 'boom', retry: true });
    });
});
