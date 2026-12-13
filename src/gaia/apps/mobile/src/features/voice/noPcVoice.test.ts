// Copyright(C) 2026 Advanced Micro Devices, Inc. All rights reserved.
// SPDX-License-Identifier: MIT

import { readdirSync, readFileSync, statSync } from 'node:fs';
import { join, relative } from 'node:path';

/**
 * Voice runs on the phone: dictation, read-aloud and voice mode use its own recognizer and voice. The PC's voice session,
 * its speech routes and the transport's voice engine stay in the code for now, but nothing in the app may reach them.
 */

const SRC = join(__dirname, '../..');

function sources(dir: string): string[] {
    return readdirSync(dir).flatMap((name) => {
        const path = join(dir, name);
        if (statSync(path).isDirectory()) return name === '__fixtures__' ? [] : sources(path);
        return /\.(ts|tsx)$/.test(name) && !/\.test\.(ts|tsx)$/.test(name) ? [path] : [];
    });
}

// The client's own definition of the routes, and the test fakes, are where they live; nothing else may use them.
const OWNERS = ['api/', 'test-support/'];
const app = sources(SRC).filter((path) => !OWNERS.some((owner) => relative(SRC, path).startsWith(owner)));

const FORBIDDEN: [string, RegExp][] = [
    ["the transport's voice engine", /gaia-transport\/voice/],
    ["the PC's voice session", /\/api\/voice\/session/],
    ["the PC's speech (read-aloud)", /\bspeak\s*\(/],
    ["the PC's speech model", /\bgetSpeechModel\b/],
    ["the PC's voice status", /\bgetVoiceStatus\b/],
    ["the PC's speech-model download", /\bdownloadVoiceModel\b/],
];

/** `speech.speak(` is the phone's own voice (GaiaSpeech); any other `speak(` would be the PC's. */
function hits(text: string, pattern: RegExp): string[] {
    return text.split('\n').filter((line) => pattern.test(line) && !(pattern.source.includes('speak') && /\bspeech\.speak\s*\(|^\s*(async\s+)?speak\s*\(|^\s*\/\/|^\s*\*/.test(line)));
}

describe('no voice path reaches the PC', () => {
    it('finds the app sources to check', () => {
        expect(app.length).toBeGreaterThan(100);
        expect(app.some((path) => path.endsWith('features/voice/voiceLoop.ts'))).toBe(true);
    });

    it.each(FORBIDDEN)('nothing in the app uses %s', (_what, pattern) => {
        const found = app.flatMap((path) => hits(readFileSync(path, 'utf8'), pattern).map((line) => `${relative(SRC, path)}: ${line.trim()}`));
        expect(found).toEqual([]);
    });
});
