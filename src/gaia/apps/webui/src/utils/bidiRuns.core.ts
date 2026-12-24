// Copyright(C) 2026 Advanced Micro Devices, Inc. All rights reserved.
// SPDX-License-Identifier: MIT

/**
 * Where right-to-left text in a line gets its own direction isolate, so what a
 * person approves reads in the order it was written. Plain bidi lets spaces,
 * symbols and numbers between two RTL words join them into one run drawn right
 * to left, so `cp א ב` would read `cp ב א`. No imports: both apps can share it.
 *
 * - `code` (commands, scripts, diffs, file content, paths, recipients): every RTL
 *   word is its own run, ending at any space, symbol or number. Drawn inside a
 *   left-to-right line, the words keep their source order left to right.
 * - `prose` (titles, names, notes): spaces, punctuation and numbers between two
 *   RTL words stay inside the run, so a sentence reads as one phrase.
 *
 * RTL digits (Arabic-Indic) are a run of their own, and so is each RTL-script
 * sign (an Arabic comma) outside a prose phrase.
 */
export type RunStyle = 'code' | 'prose';

export type BidiRun = { text: string; kind: 'plain' | 'rtl' | 'digits' | 'sign' };

const RTL_SCRIPT = /[\u0590-\u08FF\uFB1D-\uFDFF\uFE70-\uFEFC\u{10800}-\u{10FFF}\u{1E800}-\u{1EFFF}]/u;
/** Marks and joiners that belong to the letter before them. */
const IN_WORD = /^[\p{M}\u200C\u200D]$/u;
/** What a prose phrase keeps between two of its words. */
const PROSE_GAP = /^[\t \u00A0\p{M}\p{Nd}\p{P}\p{S}\u200C\u200D]$/u;

type Kind = 'rtl' | 'digits' | 'sign';

function kindOf(char: string): Kind | null {
    if (!RTL_SCRIPT.test(char) || IN_WORD.test(char)) return null;
    if (/^\p{L}$/u.test(char)) return 'rtl';
    return /^\p{Nd}$/u.test(char) ? 'digits' : 'sign';
}

/** `text` cut into runs, in source order; joined, they are `text` again. */
export function bidiRuns(text: string, style: RunStyle): BidiRun[] {
    const chars = [...text];
    const runs: BidiRun[] = [];
    let plain = '';
    let at = 0;
    while (at < chars.length) {
        const kind = kindOf(chars[at]);
        if (!kind) {
            plain += chars[at];
            at += 1;
            continue;
        }
        let end = at + 1;
        let next = end;
        while (kind !== 'sign' && next < chars.length) {
            if (kindOf(chars[next]) === kind || (kind === 'rtl' && IN_WORD.test(chars[next]))) {
                end = next += 1;
                continue;
            }
            if (style !== 'prose' || kind !== 'rtl') break;
            while (next < chars.length && kindOf(chars[next]) !== 'rtl' && PROSE_GAP.test(chars[next])) next += 1;
            if (next >= chars.length || kindOf(chars[next]) !== 'rtl') break;
        }
        if (plain) runs.push({ text: plain, kind: 'plain' });
        plain = '';
        runs.push({ text: chars.slice(at, end).join(''), kind });
        at = end;
    }
    if (plain) runs.push({ text: plain, kind: 'plain' });
    return runs;
}

/**
 * Files whose content is prose: a write preview draws each of their lines in its
 * own `dir="auto"` isolate, so a sentence reads naturally. Every other file, and a
 * file of any kind whose first line is a shebang, keeps the code rule.
 */
export const PROSE_FILE_EXTENSIONS: ReadonlySet<string> = new Set(['txt', 'text', 'md', 'markdown', 'csv', 'tsv', 'rst', 'note', 'notes']);

/** How a file's content is drawn in a preview: `prose` lines, or `code`. */
export function fileRunStyle(path: string, content: string): RunStyle {
    if (content.startsWith('#!')) return 'code';
    const name = path.split(/[\\/]/).pop() ?? '';
    const dot = name.lastIndexOf('.');
    return dot > 0 && PROSE_FILE_EXTENSIONS.has(name.slice(dot + 1).toLowerCase()) ? 'prose' : 'code';
}
