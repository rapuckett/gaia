// Copyright(C) 2026 Advanced Micro Devices, Inc. All rights reserved.
// SPDX-License-Identifier: MIT

import { parseVoicePrefs } from './voicePrefs';

describe('parseVoicePrefs', () => {
    it('reads a copy saved before auto-send existed as on', () => {
        expect(parseVoicePrefs(JSON.stringify({ language: 'en-US', voiceId: null }))).toEqual({ language: 'en-US', voiceId: null, autoSend: true, talkBack: true });
        expect(parseVoicePrefs(null).autoSend).toBe(true);
        expect(parseVoicePrefs(null).talkBack).toBe(true);
    });

    it('keeps an explicit off', () => {
        expect(parseVoicePrefs(JSON.stringify({ autoSend: false })).autoSend).toBe(false);
    });

    it('keeps talk-back off when saved off, and on when absent', () => {
        expect(parseVoicePrefs(JSON.stringify({ talkBack: false })).talkBack).toBe(false);
        expect(parseVoicePrefs(JSON.stringify({ autoSend: false })).talkBack).toBe(true);
    });
});
