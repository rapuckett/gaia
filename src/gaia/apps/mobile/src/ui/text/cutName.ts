// Copyright(C) 2026 Advanced Micro Devices, Inc. All rights reserved.
// SPDX-License-Identifier: MIT

// A file name cut to its lines by estimated width, keeping the extension: native `middle` can lose a long one, and the web has none.
import { wordWidth, type WordFont } from './fitBreaks';

/** Letters kept before the extension when there is room, so the end still reads as a word. */
const STEM_TAIL = 5;
const BREAK_AFTER = /[ \-_]/;

function extensionLength(name: string): number {
    return Array.from(/\.[^.\s]{1,10}$/.exec(name)?.[0] ?? '').length;
}

/** `head…tail` in one line: the tail takes the extension and a few letters before it, the head the rest. */
function cutOne(name: string, fits: (s: string) => boolean): string {
    if (fits(name)) return name;
    const chars = Array.from(name);
    const extension = extensionLength(name);
    let head = 0;
    let tail = extension;
    const made = (h: number, t: number) => `${chars.slice(0, h).join('').trimEnd()}…${t ? chars.slice(-t).join('').trimStart() : ''}`;
    while (head + tail < chars.length) {
        const tailFirst = tail < extension + STEM_TAIL && tail - extension <= head;
        if (tailFirst && fits(made(head, tail + 1))) tail += 1;
        else if (fits(made(head + 1, tail))) head += 1;
        else if (fits(made(head, tail + 1))) tail += 1;
        else break;
    }
    return made(head, tail);
}

/** `name` as at most `lines` lines of `room` points each, and whether anything was left out. */
export function cutName(name: string, room: number, font: WordFont, lines = 1): { text: string[]; cut: boolean } {
    const fits = (s: string) => wordWidth(s, font) <= room;
    const out: string[] = [];
    let rest = name;
    while (out.length < lines - 1 && !fits(rest)) {
        const chars = Array.from(rest);
        let end = 0;
        while (end < chars.length && fits(chars.slice(0, end + 1).join(''))) end += 1;
        // The extension is never split between lines.
        end = Math.max(1, Math.min(end, chars.length - extensionLength(rest)));
        let at = end;
        while (at > end / 2 && !BREAK_AFTER.test(chars[at - 1])) at -= 1;
        if (at <= end / 2) at = end;
        out.push(chars.slice(0, at).join('').trimEnd());
        rest = chars.slice(at).join('').trimStart();
    }
    const last = cutOne(rest, fits);
    return { text: [...out, last], cut: last !== rest };
}
