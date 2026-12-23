// Copyright(C) 2026 Advanced Micro Devices, Inc. All rights reserved.
// SPDX-License-Identifier: MIT

/**
 * Where right-to-left text in a line gets its own direction isolate, so what a
 * person approves reads in the order it was written. Plain bidi lets spaces,
 * symbols and numbers between two RTL words join them into one run drawn right
 * to left, so `cp א ב` would read `cp ב א`. No imports: both apps can share it.
 *
 * - `code` (commands, scripts, paths, file names and content): every RTL word is
 *   its own run, ending at any space, symbol or number. Drawn inside a
 *   left-to-right line, the words keep their source order left to right.
 * - `prose` (titles, names, notes): RTL words separated only by spaces stay one
 *   run, so a sentence reads naturally; any other character still ends it.
 *
 * Arabic-Indic digits are a run of their own in both styles.
 */
export type RunStyle = 'code' | 'prose';

export type BidiRun = { text: string; kind: 'plain' | 'rtl' | 'digits' };

const RTL_SCRIPT = /[\u0590-\u08FF\uFB1D-\uFDFF\uFE70-\uFEFF\u{10800}-\u{10FFF}\u{1E800}-\u{1EFFF}]/u;
const ARABIC_INDIC_DIGIT = /^[\u0660-\u0669\u06F0-\u06F9]$/;
/** Marks and joiners that belong to the letter before them. */
const IN_WORD = /^[\p{M}\u200C\u200D]$/u;
/** Spaces a prose run may hold between two of its words. */
const PROSE_GAP = /^[\u0020\u0009\u00A0]$/;

function isRtlLetter(char: string): boolean {
    return /^\p{L}$/u.test(char) && RTL_SCRIPT.test(char);
}

function isDigit(char: string): boolean {
    return ARABIC_INDIC_DIGIT.test(char);
}

/** `text` cut into runs, in source order; joined, they are `text` again. */
export function bidiRuns(text: string, style: RunStyle): BidiRun[] {
    const chars = [...text];
    const runs: BidiRun[] = [];
    let plain = '';
    const flushPlain = () => {
        if (plain) runs.push({ text: plain, kind: 'plain' });
        plain = '';
    };
    let at = 0;
    while (at < chars.length) {
        const char = chars[at];
        if (isDigit(char)) {
            let end = at + 1;
            while (end < chars.length && isDigit(chars[end])) end += 1;
            flushPlain();
            runs.push({ text: chars.slice(at, end).join(''), kind: 'digits' });
            at = end;
            continue;
        }
        if (!isRtlLetter(char)) {
            plain += char;
            at += 1;
            continue;
        }
        let end = at + 1;
        while (end < chars.length) {
            if (isRtlLetter(chars[end]) || IN_WORD.test(chars[end])) {
                end += 1;
                continue;
            }
            if (style !== 'prose' || !PROSE_GAP.test(chars[end])) break;
            let after = end;
            while (after < chars.length && PROSE_GAP.test(chars[after])) after += 1;
            if (after >= chars.length || !isRtlLetter(chars[after])) break;
            end = after;
        }
        flushPlain();
        runs.push({ text: chars.slice(at, end).join(''), kind: 'rtl' });
        at = end;
    }
    flushPlain();
    return runs;
}

