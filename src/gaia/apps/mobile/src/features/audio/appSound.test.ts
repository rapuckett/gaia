// Copyright(C) 2026 Advanced Micro Devices, Inc. All rights reserved.
// SPDX-License-Identifier: MIT

import { readdirSync, readFileSync, statSync } from 'fs';
import { join, relative, resolve } from 'path';

import { soundOn, soundSince } from './appSound';

const ROOT = resolve(__dirname, '../..');

function sourceFiles(dir: string): string[] {
    return readdirSync(dir).flatMap((name) => {
        const path = join(dir, name);
        if (statSync(path).isDirectory()) return sourceFiles(path);
        return /\.tsx?$/.test(name) && !/\.test\.tsx?$/.test(name) ? [path] : [];
    });
}

/** Players that don't report, each with why the microphone can't take them for an answer. */
const SILENT_TO_VOICE = [
    'features/settings/panes/voice/PhoneVoices.tsx', // a sample its own pane stops on leaving
    'features/voice/voiceLoop.ts', // counts its own sentences
    'platform/alertSound.ts', // a chime, without words
];

it('every player in the app reports its sound', () => {
    const players = sourceFiles(ROOT)
        .map((path) => ({ name: relative(ROOT, path), text: readFileSync(path, 'utf8') }))
        .filter(({ text }) => /createAudioPlayer\(|useAudioPlayer\(|\bspeech\.speak\(/.test(text));
    expect(players.length).toBeGreaterThan(SILENT_TO_VOICE.length);
    expect(players.filter(({ text }) => !text.includes('soundOn()')).map(({ name }) => name).sort()).toEqual(SILENT_TO_VOICE);
});

it('counts a sound from its start to its end, once, beside any other', () => {
    const now = jest.spyOn(Date, 'now');
    now.mockReturnValue(1000);
    const first = soundOn();
    const second = soundOn();
    first();
    expect(soundSince(5000)).toBe(true);
    now.mockReturnValue(2000);
    second();
    now.mockReturnValue(3000);
    second();
    expect(soundSince(2000)).toBe(true);
    expect(soundSince(2001)).toBe(false);
    now.mockRestore();
});
