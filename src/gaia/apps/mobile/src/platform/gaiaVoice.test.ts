// Copyright(C) 2026 Advanced Micro Devices, Inc. All rights reserved.
// SPDX-License-Identifier: MIT

import { FakeVoice, voiceRejection } from '@/test-support/fakeVoice';

import { closedOutcome, failureAfterRefusal, openOutcome, type VoiceOpen } from '../../modules/gaia-transport/voice';

const OPEN: VoiceOpen = {
    id: 'v1',
    pcId: 'pc-1',
    url: 'wss://192.168.1.20:4443/api/voice/session',
    purpose: 'voice',
    language: 'en',
    volume: 1,
    muted: false,
};

async function rejectionOf(voice: FakeVoice): Promise<unknown> {
    try {
        await voice.open(OPEN);
    } catch (err) {
        return err;
    }
    throw new Error('the open resolved');
}

describe('a rejected voice open', () => {
    it.each(['mic_denied', 'mic_missing', 'mic_busy', 'session_lost'] as const)('%s keeps its voice code', async (code) => {
        const voice = new FakeVoice();
        voice.openError = voiceRejection(code, 'why');
        expect(openOutcome(await rejectionOf(voice))).toEqual({ kind: 'failure', failure: { code, detail: 'why' }, networkFailure: false });
    });

    it('a network failure is a lost session that the connection layer also hears about', () => {
        expect(openOutcome(voiceRejection('network', 'Wi-Fi dropped'))).toEqual({
            kind: 'failure',
            failure: { code: 'session_lost', detail: 'Wi-Fi dropped' },
            networkFailure: true,
        });
    });

    it('a pin mismatch goes to the pin mismatch flow', () => {
        expect(openOutcome(voiceRejection('pin_mismatch'))).toEqual({ kind: 'pin_mismatch' });
    });

    it.each(['not_paired', 'origin_mismatch', 'keychain'] as const)('%s goes to the re-pair flow', (code) => {
        expect(openOutcome(voiceRejection(code))).toEqual({ kind: 'repair', code });
    });

    it('a refused handshake asks for the voice status to be checked', () => {
        expect(openOutcome(voiceRejection('refused', 'HTTP 403'))).toEqual({ kind: 'check_status' });
    });

    it('a pause or a close while connecting is left to onPaused and the caller', () => {
        expect(openOutcome(voiceRejection('paused'))).toEqual({ kind: 'paused' });
        expect(openOutcome(voiceRejection('aborted'))).toEqual({ kind: 'aborted' });
    });

    it('anything else is a bad request with what native said, never a silent success', () => {
        expect(openOutcome(new Error('boom'))).toEqual({ kind: 'failure', failure: { code: 'bad_request', detail: 'boom' }, networkFailure: false });
    });
});

describe('after a refused handshake', () => {
    it('the status check that throws (device gone, pending) is what the caller sees', async () => {
        const gone = Object.assign(new Error('device_unknown'), { status: 401 });
        await expect(failureAfterRefusal(() => Promise.reject(gone))).rejects.toBe(gone);
    });

    it('a status that answers leaves a lost session', async () => {
        const probe = jest.fn(() => Promise.resolve({ ready: true }));
        await expect(failureAfterRefusal(probe)).resolves.toEqual({ code: 'session_lost', detail: 'the PC refused the voice connection' });
        expect(probe).toHaveBeenCalledTimes(1);
    });
});

describe('a session that ends', () => {
    it('with 1008 means the PC revoked this phone', () => {
        expect(closedOutcome({ id: 'v1', code: 1008, reason: 'device revoked' })).toEqual({ kind: 'revoked' });
    });

    it('with an error keeps its code, and a network error tells the connection layer', () => {
        expect(closedOutcome({ id: 'v1', code: 1006, reason: '', error: 'session_lost', message: 'too slow' })).toEqual({
            kind: 'failure',
            failure: { code: 'session_lost', detail: 'too slow' },
            networkFailure: false,
        });
        expect(closedOutcome({ id: 'v1', code: 1006, reason: '', error: 'network', message: 'no answer' })).toEqual({
            kind: 'failure',
            failure: { code: 'session_lost', detail: 'no answer' },
            networkFailure: true,
        });
    });

    it('cleanly, without an error first, is a lost session', () => {
        expect(closedOutcome({ id: 'v1', code: 1000, reason: '' })).toEqual({
            kind: 'failure',
            failure: { code: 'session_lost', detail: 'closed with code 1000' },
            networkFailure: false,
        });
    });
});

describe('the fake voice module', () => {
    it('plays the PC and the platform the way the native module reports them', async () => {
        const voice = new FakeVoice();
        const events: string[] = [];
        voice.addListener('onVoiceEvent', (e) => events.push(JSON.parse(e.json).type));
        voice.addListener('onPlayback', (e) => events.push(`playback:${e.state}${e.flushed ? ':flushed' : ''}`));
        voice.addListener('onPaused', (e) => events.push(`paused:${e.reason}`));
        await voice.open(OPEN);
        voice.server('v1', { type: 'ready', speech: true });
        voice.speech('v1', 4800);
        voice.interrupt('v1');
        voice.speech('v1', 2400);
        voice.play('v1', 2400);
        expect(() => voice.send('v1', JSON.stringify({ type: 'playback', on: true }))).toThrow(/sends playback itself/);
        voice.send('v1', JSON.stringify({ type: 'speak', text: 'Hi.', kind: 'spoken' }));
        voice.pause('v1', 'interruption');
        voice.send('v1', JSON.stringify({ type: 'commit' }));
        expect(events).toEqual(['ready', 'playback:playing', 'playback:idle:flushed', 'playback:playing', 'playback:idle', 'paused:interruption']);
        expect(voice.sent.map((s) => s.message.type)).toEqual(['speak']);
        expect(voice.interrupts).toEqual(['v1']);
        expect(voice.isOpen('v1')).toBe(false);
    });
});
