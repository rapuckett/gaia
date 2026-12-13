// Copyright(C) 2026 Advanced Micro Devices, Inc. All rights reserved.
// SPDX-License-Identifier: MIT

import { Dictation, DICTATION_LIMIT_MS, FINAL_WAIT_MS, type DictationDeps } from './dictation';
import { FakeSpeech } from './fakeSpeech';
import type { SpeechUnavailable } from './speechTypes';

function setup(over: Partial<DictationDeps> = {}) {
    const speech = new FakeSpeech();
    const heard: string[] = [];
    const unavailable: SpeechUnavailable[] = [];
    const deps: DictationDeps = { speech, onText: (t) => heard.push(t), onUnavailable: (u) => unavailable.push(u), ...over };
    return { speech, heard, unavailable, d: new Dictation(deps) };
}

const settle = () => new Promise((resolve) => setTimeout(resolve, 0));

describe('Dictation', () => {
    afterEach(() => jest.useRealTimers());

    it("listens on the phone's own recognizer, with partials, and puts the words in the box on Stop", async () => {
        const { speech, heard, d } = setup();
        await d.start('en-US');
        expect(speech.listens).toEqual([{ tag: 'en-US', partials: true }]);
        expect(d.getState().phase).toBe('listening');

        speech.emitPartial('note for the');
        expect(d.getState().partial).toBe('note for the');
        speech.emitPartial('note for the team');

        d.stop();
        expect(d.getState().phase).toBe('finishing');
        expect(speech.stops).toBe(1);
        await settle();
        expect(heard).toEqual(['note for the team']);
        expect(d.getState().phase).toBe('idle');
        expect(speech.listenerCount('partial')).toBe(0);
    });

    it('ends when the recognizer ends on its own', async () => {
        const { speech, heard, d } = setup();
        await d.start('en-US');
        speech.emitFinal('Buy milk.');
        expect(heard).toEqual(['Buy milk.']);
        expect(d.getState().phase).toBe('idle');
    });

    it('an empty recognition puts nothing in the box', async () => {
        const { speech, heard, d } = setup();
        await d.start('en-US');
        speech.emitFinal('');
        expect(heard).toEqual(['']);
        expect(d.getState()).toMatchObject({ phase: 'idle', committed: '', error: null });
    });

    it('uses the words shown when the final never comes, and cancels the recognizer', async () => {
        jest.useFakeTimers();
        const { speech, heard, d } = setup();
        await d.start('en-US');
        speech.emitPartial('the demo moved');
        speech.finalText = null;
        // A recognizer that never answers the stop.
        speech.stopListening = async () => {
            speech.stops += 1;
        };
        d.stop();
        jest.advanceTimersByTime(FINAL_WAIT_MS);
        expect(heard).toEqual(['the demo moved']);
        expect(speech.cancels).toBe(1);
    });

    it('stops itself at the five-minute cap and says so', async () => {
        jest.useFakeTimers();
        const { speech, heard, d } = setup();
        await d.start('en-US');
        speech.emitPartial('a long note');
        jest.advanceTimersByTime(DICTATION_LIMIT_MS);
        expect(speech.stops).toBe(1);
        await Promise.resolve();
        await Promise.resolve();
        expect(heard).toEqual(['a long note']);
        expect(d.getState().limited).toBe(true);
    });

    it('a refusal says why and never opens anything else', async () => {
        const { speech, heard, unavailable, d } = setup();
        speech.listenRefusal = { reason: 'language_not_on_device', language: 'ar-SA' };
        await d.start('ar-SA');
        expect(unavailable).toEqual([{ reason: 'language_not_on_device', language: 'ar-SA' }]);
        expect(heard).toEqual([]);
        expect(d.getState()).toMatchObject({ phase: 'idle', error: null });
    });

    it('a permission turned off mid-run keeps the words heard and says why', async () => {
        const { speech, heard, unavailable, d } = setup();
        await d.start('en-US');
        speech.emitPartial('hello there');
        speech.emitListenError({ reason: 'no_permission', which: 'speech' });
        expect(heard).toEqual(['hello there']);
        expect(unavailable).toEqual([{ reason: 'no_permission', which: 'speech' }]);
        expect(d.getState().phase).toBe('idle');
    });

    it('a recognizer failure shows its detail and keeps the words heard', async () => {
        const { speech, heard, d } = setup();
        await d.start('en-US');
        speech.emitPartial('half a');
        speech.emitListenError({ reason: 'failed', detail: 'audio engine stopped' });
        expect(heard).toEqual(['half a']);
        expect(d.getState().error).toEqual({ detail: 'audio engine stopped' });
    });

    it('going away cancels without putting anything anywhere', async () => {
        const { speech, heard, d } = setup();
        await d.start('en-US');
        speech.emitPartial('never mind');
        d.dispose();
        expect(speech.cancels).toBe(1);
        expect(heard).toEqual([]);
    });
});
