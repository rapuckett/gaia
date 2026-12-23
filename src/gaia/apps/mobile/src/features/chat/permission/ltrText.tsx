// Copyright(C) 2026 Advanced Micro Devices, Inc. All rights reserved.
// SPDX-License-Identifier: MIT

import { useDirection } from '@/i18n/useT';
import { Text, type TextProps } from '@/ui';
import { breakPath } from '@/ui/text/breakPath';
import { contentDir } from '@/ui/text/direction';

const RIGHT_TO_LEFT = /[\u0590-\u08FF\uFB1D-\uFDFF\uFE70-\uFEFC\u{10800}-\u{10FFF}\u{1E800}-\u{1EFFF}]/u;
const DIRECTION_MARK = /[\u200E\u200F]/;
const LETTER = /\p{L}/u;
const DIGIT = /\p{Nd}/u;
/** What a word keeps: its vowel signs, and the joiners that shape it. */
const JOINED = /[\p{M}\u200C\u200D]/u;
/** What a phrase of prose keeps between two of its words, by the desktop's rule. */
const BETWEEN = /[\t \u00A0\p{M}\p{Nd}\p{P}\p{S}\u200C\u200D]/u;

type Kind = 'letters' | 'digits' | 'sign';
const kindOf = (char: string): Kind | null => (!RIGHT_TO_LEFT.test(char) || JOINED.test(char) ? null : LETTER.test(char) ? 'letters' : DIGIT.test(char) ? 'digits' : 'sign');

/**
 * `text` with each right-to-left word held on its own, so words, numbers and symbols stay in the order they are written.
 * In `prose` a whole phrase is held instead, so a sentence reads as one. For drawing only.
 */
export function heldWords(text: string, prose = false): string {
    if (!RIGHT_TO_LEFT.test(text)) return text;
    const chars = [...text];
    let out = '';
    for (let at = 0; at < chars.length; ) {
        const kind = kindOf(chars[at]);
        let end = at + 1;
        for (let next = end; kind && kind !== 'sign' && next < chars.length; ) {
            if (kindOf(chars[next]) === kind || (kind === 'letters' && JOINED.test(chars[next]))) {
                end = next += 1;
                continue;
            }
            if (!prose || kind !== 'letters') break;
            while (next < chars.length && kindOf(chars[next]) !== 'letters' && BETWEEN.test(chars[next])) next += 1;
            if (next >= chars.length || kindOf(chars[next]) !== 'letters') break;
        }
        const run = chars.slice(at, end).join('');
        out += kind ? `\u2068${run}\u2069` : run;
        at = end;
    }
    return out;
}

/** `text` as one left-to-right run, for drawing only. It opens with a mark of its own, so a text in brackets doesn't pass for a translation's gloss. */
export const heldLtr = (text: string, prose = false): string => `\u200E\u2066${heldWords(text, prose)}\u2069`;

const needsHold = (line: string): boolean => line.trim() !== '' && (RIGHT_TO_LEFT.test(line) || DIRECTION_MARK.test(line) || !LETTER.test(line));

type Look = Omit<TextProps, 'children' | 'dir'> & { text: string };

/**
 * Text that reads left to right, in the order it is written. Android ignores `dir` and guesses from the first letter, so a
 * line that could run the other way is held; its label stays as given, and it can't be selected, so no mark is copied.
 */
export function LtrText({ text, prose, path, selectable, accessibilityLabel, ...look }: Look & { prose?: boolean }) {
    const lines = text.split('\n');
    const held = lines.some(needsHold);
    const shown = path ? breakPath(text) : text;
    return (
        <Text {...look} dir="ltr" selectable={selectable && !held} accessibilityLabel={accessibilityLabel ?? (held || shown !== text ? text : undefined)}>
            {/* A line break ends whatever holds the text, so each line is held on its own. */}
            {held ? shown.split('\n').map((line, i) => (needsHold(lines[i]) ? heldLtr(line, prose) : line)).join('\n') : shown}
        </Text>
    );
}

/** A title, a sentence or a message: it runs as its own first letter does, with what follows a right-to-left phrase kept after it. */
export function ProseText({ text, accessibilityLabel, ...look }: Look) {
    const dir = contentDir(text, useDirection());
    if (!RIGHT_TO_LEFT.test(text)) {
        return (
            <Text {...look} dir="auto" accessibilityLabel={accessibilityLabel}>
                {text}
            </Text>
        );
    }
    return (
        // The phrases no longer say which way the text runs, so a mark before them does.
        <Text {...look} dir={dir} align={dir} accessibilityLabel={accessibilityLabel ?? text}>
            {`${dir === 'rtl' ? '\u200F' : '\u200E'}${heldWords(text, true)}`}
        </Text>
    );
}
