// Copyright(C) 2026 Advanced Micro Devices, Inc. All rights reserved.
// SPDX-License-Identifier: MIT

import { FakeVoice, voiceRejection } from '@/test-support/fakeVoice';

import { Dictation, FINAL_WAIT_MS, type DictationDeps } from './dictation';

const TARGET = { pcId: 'pc-1', url: 'wss://192.168.1.20:4443/api/voice/session' };

function setup(over: Partial<DictationDeps> = {}) {
    const voice = new FakeVoice();
    const heard: string[] = [];
    const deps: DictationDeps = {
        voice,
        target: TARGET,
        language: 'en',
        onText: (t) => heard.push(t),
        probeStatus: jest.fn().mockResolvedValue({}),
        onNetworkFailure: jest.fn(),
        ...over,
    };
    return { voice, heard, deps, d: new Dictation(deps) };
}

const id = (v: FakeVoice) => v.opened[0]!.id;

describe('Dictation', () => {
    afterEach(() => jest.useRealTimers());

    it('opens a dictation session, keeps the words heard and puts them in the box on Stop', async () => {
        const { voice, heard, d } = setup();
        await d.start();
        expect(voice.opened[0]).toMatchObject({ purpose: 'dictation', pcId: 'pc-1', url: TARGET.url, language: 'en', muted: false });
        expect(d.getState().phase).toBe('listening');

        voice.server(id(voice), { type: 'partial', text: 'note for the' });
        voice.server(id(voice), { type: 'final', text: 'Note for the team.' });
        voice.server(id(voice), { type: 'partial', text: 'the demo' });
        expect(d.getState()).toMatchObject({ committed: 'Note for the team.', partial: 'the demo' });

        d.stop();
        expect(d.getState().phase).toBe('finishing');
        expect(voice.sent.map((s) => s.message)).toEqual([{ type: 'commit' }]);
        voice.server(id(voice), { type: 'final', text: 'The demo moved.' });
        expect(heard).toEqual(['Note for the team. The demo moved.']);
        expect(d.getState().phase).toBe('idle');
        expect(voice.closed).toEqual([id(voice)]);
    });

    it('stops at once when nothing is being recognized', async () => {
        const { voice, heard, d } = setup();
        await d.start();
        voice.server(id(voice), { type: 'final', text: 'Hello.' });
        d.stop();
        expect(voice.sent).toEqual([]);
        expect(heard).toEqual(['Hello.']);
    });

    it('uses the words shown when the last final never comes', async () => {
        jest.useFakeTimers();
        const { voice, heard, d } = setup();
        await d.start();
        voice.server(id(voice), { type: 'partial', text: 'almost there' });
        d.stop();
        jest.advanceTimersByTime(FINAL_WAIT_MS);
        expect(heard).toEqual(['almost there']);
        expect(d.getState().phase).toBe('idle');
    });

    it('a lock or call puts final and partial words in the box, unsent, with no notice', async () => {
        const { voice, heard, d } = setup();
        await d.start();
        voice.server(id(voice), { type: 'final', text: 'First part.' });
        voice.server(id(voice), { type: 'partial', text: 'and the rest' });
        voice.pause(id(voice), 'interruption');
        expect(heard).toEqual(['First part. and the rest']);
        expect(d.getState()).toMatchObject({ phase: 'idle', error: null, block: null });
    });

    it('the five-minute limit stops it and says so', async () => {
        const { voice, heard, d } = setup();
        await d.start();
        voice.server(id(voice), { type: 'final', text: 'Long note.' });
        voice.server(id(voice), { type: 'limit', seconds: 300 });
        expect(heard).toEqual(['Long note.']);
        expect(d.getState()).toMatchObject({ phase: 'idle', limited: true });
    });

    it('a connection that is not a paired PC shows the pairing notice and opens nothing', async () => {
        const { voice, d } = setup({ target: null });
        await d.start();
        expect(voice.opened).toEqual([]);
        expect(d.getState()).toMatchObject({ phase: 'idle', block: 'needs_paired_pc' });
    });

    it('a refused handshake re-reads the voice status, then reports a lost session', async () => {
        const probeStatus = jest.fn().mockResolvedValue({});
        const { voice, d } = setup({ probeStatus });
        voice.openError = voiceRejection('refused', 'HTTP 403');
        await d.start();
        expect(probeStatus).toHaveBeenCalledTimes(1);
        expect(d.getState()).toMatchObject({ phase: 'idle', error: { code: 'session_lost' } });
    });

    it('a status read that fails (the device is gone) still ends in a card with the reason', async () => {
        const { voice, d } = setup({ probeStatus: jest.fn().mockRejectedValue(new Error('device unknown')) });
        voice.openError = voiceRejection('refused');
        await d.start();
        expect(d.getState().error).toEqual({ code: 'session_lost', detail: 'device unknown' });
    });

    it('a failed open keeps the voice code and tells the connection layer about a network failure', async () => {
        const net = setup();
        net.voice.openError = voiceRejection('network', 'Wi-Fi dropped');
        await net.d.start();
        expect(net.deps.onNetworkFailure).toHaveBeenCalled();
        expect(net.d.getState().error).toEqual({ code: 'session_lost', detail: 'Wi-Fi dropped' });

        const busy = setup();
        busy.voice.openError = voiceRejection('mic_busy', 'in a call');
        await busy.d.start();
        expect(busy.d.getState().error).toEqual({ code: 'mic_busy', detail: 'in a call' });
    });

    it('a pin mismatch or lost pairing points at pairing', async () => {
        const { voice, d } = setup();
        voice.openError = voiceRejection('pin_mismatch');
        await d.start();
        expect(d.getState().block).toBe('needs_paired_pc');
    });

    it('the PC ending the session with an error keeps the words and shows that error', async () => {
        const { voice, heard, d } = setup();
        await d.start();
        voice.server(id(voice), { type: 'final', text: 'Kept.' });
        voice.end({ id: id(voice), code: 1011, reason: '', error: 'model_missing', message: 'whisper-small' });
        await Promise.resolve();
        expect(heard).toEqual(['Kept.']);
        expect(d.getState().error).toEqual({ code: 'model_missing', detail: 'whisper-small' });
    });

    it('a pause that needs a card (mic busy) keeps the words and shows it', async () => {
        const { voice, heard, d } = setup();
        await d.start();
        voice.server(id(voice), { type: 'final', text: 'Before the call.' });
        voice.pause(id(voice), 'interruption', 'mic_busy');
        expect(heard).toEqual(['Before the call.']);
        expect(d.getState().error?.code).toBe('mic_busy');
    });

    it('relays the mic level and resets it at the end', async () => {
        const { voice, d } = setup();
        await d.start();
        voice.level({ id: id(voice), mic: 0.4, speech: 0 });
        expect(d.getLevel()).toBe(0.4);
        d.stop();
        expect(d.getLevel()).toBe(0);
    });
});
