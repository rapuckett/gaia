// Copyright(C) 2026 Advanced Micro Devices, Inc. All rights reserved.
// SPDX-License-Identifier: MIT

import { AUTO_SEND_MS, Dictation, DICTATION_LIMIT_MS, FINAL_WAIT_MS, type DictationDeps } from './dictation';
import { FakeSpeech } from './fakeSpeech';
import type { SpeechUnavailable } from './speechTypes';
import { ENDPOINT_FLOOR_MS } from './voiceLoop';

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

    it('going away stops the microphone and hands over the words heard so far', async () => {
        const { speech, heard, d } = setup();
        await d.start('en-US');
        speech.emitPartial('buy milk');
        d.dispose();
        expect(speech.cancels).toBe(1);
        expect(heard).toEqual(['buy milk']);
    });
});

describe('Dictation auto-send', () => {
    afterEach(() => jest.useRealTimers());

    async function ready(over: Partial<DictationDeps> = {}) {
        jest.useFakeTimers();
        const sent: string[] = [];
        const s = setup({ autoSend: true, onAutoSend: (t) => sent.push(t), ...over });
        await s.d.start('en-US');
        return { ...s, sent };
    }

    it('counts down after a pause and then sends the words heard', async () => {
        const { speech, d, sent, heard } = await ready();
        speech.emitPartial('note for the team');
        jest.advanceTimersByTime(ENDPOINT_FLOOR_MS - 1);
        expect(d.getState().sending).toBe(false);
        jest.advanceTimersByTime(1);
        expect(d.getState().sending).toBe(true);
        jest.advanceTimersByTime(AUTO_SEND_MS - 1);
        expect(sent).toEqual([]);
        jest.advanceTimersByTime(1);
        expect(sent).toEqual(['note for the team']);
        expect(heard).toEqual([]);
        expect(d.getState()).toMatchObject({ phase: 'idle', sending: false });
        expect(speech.cancels).toBe(1);
    });

    it('a final before the pause timer still counts down, then sends', async () => {
        const { speech, d, sent, heard } = await ready();
        speech.emitPartial('note for the team');
        speech.emitFinal('note for the team');
        expect(d.getState()).toMatchObject({ phase: 'listening', sending: true });
        jest.advanceTimersByTime(AUTO_SEND_MS - 1);
        expect(sent).toEqual([]);
        jest.advanceTimersByTime(1);
        expect(sent).toEqual(['note for the team']);
        expect(heard).toEqual([]);
        expect(d.getState()).toMatchObject({ phase: 'idle', sending: false });
        expect(speech.cancels).toBe(0);
    });

    it('cancelling the countdown after a final leaves the words in the box at once', async () => {
        const { speech, d, sent, heard } = await ready();
        speech.emitFinal('note for the team');
        d.stop();
        expect(heard).toEqual(['note for the team']);
        expect(speech.stops).toBe(0);
        expect(d.getState()).toMatchObject({ phase: 'idle', sending: false });
        jest.advanceTimersByTime(AUTO_SEND_MS * 2 + FINAL_WAIT_MS);
        expect(sent).toEqual([]);
        expect(heard).toEqual(['note for the team']);
    });

    it('a final under the word minimum stays in the box and never sends', async () => {
        const { speech, d, sent, heard } = await ready();
        speech.emitFinal('um');
        expect(heard).toEqual(['um']);
        expect(d.getState().sending).toBe(false);
        jest.advanceTimersByTime(AUTO_SEND_MS * 2);
        expect(sent).toEqual([]);
    });

    it('keeps talking: the countdown stops and starts again at the next pause', async () => {
        const { speech, d, sent } = await ready();
        speech.emitPartial('note for the');
        jest.advanceTimersByTime(ENDPOINT_FLOOR_MS + 800);
        expect(d.getState().sending).toBe(true);
        speech.emitPartial('note for the team');
        expect(d.getState().sending).toBe(false);
        jest.advanceTimersByTime(ENDPOINT_FLOOR_MS + AUTO_SEND_MS - 1);
        expect(sent).toEqual([]);
        jest.advanceTimersByTime(1);
        expect(sent).toEqual(['note for the team']);
    });

    it('stopping, or tapping the field, cancels it and nothing sends until dictation starts again', async () => {
        const { speech, d, sent, heard } = await ready();
        speech.emitPartial('note for the team');
        jest.advanceTimersByTime(ENDPOINT_FLOOR_MS + 100);
        d.stop();
        expect(d.getState().sending).toBe(false);
        jest.advanceTimersByTime(FINAL_WAIT_MS);
        expect(sent).toEqual([]);
        expect(heard).toEqual(['note for the team']);
        await Promise.resolve();
        await Promise.resolve();
        await d.start('en-US');
        speech.emitPartial('another note here');
        jest.advanceTimersByTime(ENDPOINT_FLOOR_MS + AUTO_SEND_MS);
        expect(sent).toEqual(['another note here']);
    });

    it('a cancel before the pause also holds: later talking never sends', async () => {
        const { speech, d, sent } = await ready();
        speech.emitPartial('note for');
        d.cancelAutoSend();
        speech.emitPartial('note for the team');
        jest.advanceTimersByTime(ENDPOINT_FLOOR_MS + AUTO_SEND_MS);
        expect(sent).toEqual([]);
        expect(d.getState().phase).toBe('listening');
    });

    it('Send during the countdown sends at once', async () => {
        const { speech, d, sent } = await ready();
        speech.emitPartial('note for the team');
        jest.advanceTimersByTime(ENDPOINT_FLOOR_MS);
        d.sendNow();
        expect(sent).toEqual(['note for the team']);
    });

    it('never sends fewer than two words, counting what was typed before', async () => {
        const { speech, d, sent } = await ready();
        speech.emitPartial('um');
        jest.advanceTimersByTime(ENDPOINT_FLOOR_MS + AUTO_SEND_MS);
        speech.emitPartial('...');
        jest.advanceTimersByTime(ENDPOINT_FLOOR_MS + AUTO_SEND_MS);
        expect(sent).toEqual([]);
        expect(d.getState().sending).toBe(false);

        const typed = await ready({ typedText: 'Remind me' });
        typed.speech.emitPartial('okay');
        jest.advanceTimersByTime(ENDPOINT_FLOOR_MS + AUTO_SEND_MS);
        expect(typed.sent).toEqual(['okay']);
    });

    it('never sends while a reply is running, or with the setting off', async () => {
        const running = await ready({ running: true });
        running.speech.emitPartial('note for the team');
        jest.advanceTimersByTime(ENDPOINT_FLOOR_MS + AUTO_SEND_MS);
        expect(running.sent).toEqual([]);

        const off = await ready({ autoSend: false });
        off.speech.emitPartial('note for the team');
        jest.advanceTimersByTime(ENDPOINT_FLOOR_MS + AUTO_SEND_MS);
        expect(off.sent).toEqual([]);
        expect(off.d.getState().sending).toBe(false);
    });

    it('the recognizer ending mid-countdown does not stop the send', async () => {
        const { speech, d, sent } = await ready();
        speech.emitPartial('note for the team');
        jest.advanceTimersByTime(ENDPOINT_FLOOR_MS);
        speech.emitFinal('Note for the team.');
        expect(d.getState().sending).toBe(true);
        jest.advanceTimersByTime(AUTO_SEND_MS);
        expect(sent).toEqual(['Note for the team.']);
    });
});
