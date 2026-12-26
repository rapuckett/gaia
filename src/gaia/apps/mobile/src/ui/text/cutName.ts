// Copyright(C) 2026 Advanced Micro Devices, Inc. All rights reserved.
// SPDX-License-Identifier: MIT

// A file name cut to its lines by estimated width, keeping the extension: native `middle` can lose a long one, and the web has none.
import { wordWidth, type WordFont } from './fitBreaks';

/** Letters kept before the extension when there is room, so the end still reads as a word. */
const STEM_TAIL = 5;
const BREAK_AFTER = /[ \-_]/;
// What belongs to the character before it: marks and variation selectors, joiners, skin tones, emoji tags, Korean vowels and finals.
const JOINS = /^(?:\p{M}|\u200C|\u200D|[\u1160-\u11FF]|[\u{1F3FB}-\u{1F3FF}]|[\u{E0020}-\u{E007F}])$/u;
const FLAG_HALF = /^[\u{1F1E6}-\u{1F1FF}]$/u;
const MARK = /\p{M}/gu;
const ARABIC = /[\u0600-\u06FF\u0750-\u077F\u08A0-\u08FF]/g;
// An Arabic letter's average advance, erring wide; kept here so the catalog's break points don't move.
const ARABIC_EM = 0.6;

/** `text` as the pieces a cut may fall between. By hand: iPhone's engine has no Intl.Segmenter. */
export function clusters(text: string): string[] {
    const out: string[] = [];
    for (const char of Array.from(text)) {
        const before = out[out.length - 1];
        const joined = before !== undefined && (JOINS.test(char) || before.endsWith('\u200D') || (FLAG_HALF.test(char) && FLAG_HALF.test(before)));
        if (joined) out[out.length - 1] = before + char;
        else out.push(char);
    }
    return out;
}

export function nameWidth(text: string, font: WordFont): number {
    const drawn = text.replace(MARK, '');
    const arabic = drawn.match(ARABIC)?.length ?? 0;
    return wordWidth(drawn.replace(ARABIC, ''), font) + arabic * ARABIC_EM * font.size;
}

function extensionLength(name: string): number {
    return clusters(/\.[^.\s]{1,10}$/.exec(name)?.[0] ?? '').length;
}

/** `head…tail` in one line: the tail takes the extension and a few letters before it, the head the rest. */
function cutOne(name: string, fits: (s: string) => boolean): string {
    if (fits(name)) return name;
    const chars = clusters(name);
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
    const fits = (s: string) => nameWidth(s, font) <= room;
    const out: string[] = [];
    let rest = name;
    while (out.length < lines - 1 && !fits(rest)) {
        const chars = clusters(rest);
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
