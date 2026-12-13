// Copyright(C) 2026 Advanced Micro Devices, Inc. All rights reserved.
// SPDX-License-Identifier: MIT

import { File as DeviceFile, Paths } from 'expo-file-system';
import { Platform } from 'react-native';

import type { PickedFile } from './pickFiles';

/** The desktop composer's threshold (`LARGE_PASTE_LINES` in webui Composer.tsx). */
export const LARGE_PASTE_LINES = 30;

/** A long run of text that arrived in one change, where it sits, and how many lines it has. */
export interface LargePaste {
    /** The run as it sits in the box, so exactly this is taken out. */
    text: string;
    /** What goes in the file: the run without a line break it only borrowed from the text around it. */
    body: string;
    start: number;
    lines: number;
}

/** The run `next` inserted into `prev`, when it has at least LARGE_PASTE_LINES lines; null for typing, small pastes and deletions. */
export function detectLargePaste(prev: string, next: string): LargePaste | null {
    if (next.length - prev.length < LARGE_PASTE_LINES - 1) return null;
    let start = 0;
    const room = Math.min(prev.length, next.length);
    while (start < room && prev[start] === next[start]) start++;
    let tail = 0;
    while (tail < room - start && prev[prev.length - 1 - tail] === next[next.length - 1 - tail]) tail++;
    const text = next.slice(start, next.length - tail).replace(/\r\n?/g, '\n');
    // The caret sat after a line break, so the match may end the run with that break instead of starting it.
    const body = start > 0 && next[start - 1] === '\n' && text.endsWith('\n') ? text.slice(0, -1) : text;
    const lines = body ? body.split('\n').length : 0;
    return lines >= LARGE_PASTE_LINES ? { text, body, start, lines } : null;
}

/** `value` with the pasted run taken out, and the line break that set it apart, so no blank line is left; null when the run is no longer there. */
export function withoutPaste(value: string, { text, start }: LargePaste): string | null {
    if (value.slice(start, start + text.length) !== text) return null;
    let before = value.slice(0, start);
    let after = value.slice(start + text.length);
    if (after.startsWith('\n') && (before === '' || before.endsWith('\n'))) after = after.slice(1);
    else if (after === '' && before.endsWith('\n')) before = before.slice(0, -1);
    return before + after;
}

/** The pasted text as the text file the desktop attaches, named like it. */
export async function pastedTextFile({ body, lines }: LargePaste): Promise<PickedFile> {
    const name = `pasted-text-${lines}-lines.txt`;
    const base = { name, mimeType: 'text/plain', modified: Date.now() };
    if (Platform.OS === 'web') {
        const blob = new Blob([body], { type: 'text/plain' });
        return { ...base, uri: URL.createObjectURL(blob), size: blob.size, blob };
    }
    const file = new DeviceFile(Paths.cache, name);
    file.create({ overwrite: true });
    await file.write(body);
    return { ...base, uri: file.uri, size: new TextEncoder().encode(body).length };
}
