// Copyright(C) 2026 Advanced Micro Devices, Inc. All rights reserved.
// SPDX-License-Identifier: MIT

import { readAloudStopped, recognizerStopped, sceneVoices } from './sceneText';

describe('dev scene text per platform', () => {
    it('Android scenes carry no iOS voice names or codes', () => {
        const text = [recognizerStopped('android'), readAloudStopped('android'), ...sceneVoices('android').map((v) => v.name)].join(' ');
        expect(text).not.toMatch(/AVSpeech|-10868|-11800|Ava|Evan|Samantha/);
        expect(sceneVoices('android').some((v) => v.name === 'English (US) voice 2')).toBe(true);
    });

    it('iOS scenes keep the iOS ones', () => {
        expect(recognizerStopped('ios')).toMatch(/-10868/);
        expect(readAloudStopped('ios')).toMatch(/AVSpeechSynthesizer/);
        expect(sceneVoices('ios').map((v) => v.name)).toContain('Samantha');
    });
});
