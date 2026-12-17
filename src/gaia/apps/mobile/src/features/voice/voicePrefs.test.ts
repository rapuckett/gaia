// Copyright(C) 2026 Advanced Micro Devices, Inc. All rights reserved.
// SPDX-License-Identifier: MIT

import { parseVoicePrefs } from './voicePrefs';

describe('parseVoicePrefs', () => {
    it('reads a copy saved before auto-send existed as on', () => {
        expect(parseVoicePrefs(JSON.stringify({ language: 'en-US', voiceId: null }))).toEqual({ language: 'en-US', voiceId: null, autoSend: true });
        expect(parseVoicePrefs(null).autoSend).toBe(true);
    });

    it('keeps an explicit off', () => {
        expect(parseVoicePrefs(JSON.stringify({ autoSend: false })).autoSend).toBe(false);
    });
});
