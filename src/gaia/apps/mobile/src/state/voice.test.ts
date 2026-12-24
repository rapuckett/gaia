// Copyright(C) 2026 Advanced Micro Devices, Inc. All rights reserved.
// SPDX-License-Identifier: MIT

import { VOICE_START, useVoiceStore } from './voice';

const get = () => useVoiceStore.getState();

describe('voice state', () => {
    beforeEach(() => get().reset());

    it('has no phone notice, and starts idle with the mic not yet asked', () => {
        expect(get()).not.toHaveProperty('phoneNotice');
        expect(get()).toMatchObject({ open: false, phase: 'warming', pausedBy: null, micPermission: 'undetermined' });
    });

    it('begin opens a fresh session and keeps what is known about the mic', () => {
        get().setMicPermission('granted');
        useVoiceStore.setState({ heard: 'old', waiting: true, error: { code: 'session_lost' } as never });
        get().begin('s1', { pushToTalk: true });
        expect(get()).toMatchObject({ open: true, sessionId: 's1', phase: 'warming', heard: '', waiting: false, error: null, pushToTalk: true, micPermission: 'granted' });
    });

    it('pause records why, keeps the last words, and resume warms up again', () => {
        get().begin('s1');
        useVoiceStore.setState({ phase: 'listening', heard: 'what is the weather', heardPartial: true, holding: true });
        get().pause('route');
        expect(get()).toMatchObject({ phase: 'paused', pausedBy: 'route', heard: 'what is the weather', heardPartial: false, holding: false });
        get().resume();
        expect(get()).toMatchObject({ phase: 'warming', pausedBy: null, open: true });
    });

    it('reset closes the session but not the mic permission', () => {
        get().begin('s1');
        get().setMicPermission('blocked');
        get().reset();
        expect(get()).toMatchObject({ ...VOICE_START, micPermission: 'blocked' });
    });
});
