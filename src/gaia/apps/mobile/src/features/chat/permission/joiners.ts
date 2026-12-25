// Copyright(C) 2026 Advanced Micro Devices, Inc. All rights reserved.
// SPDX-License-Identifier: MIT

import { visibleSourceCode } from '@webui/utils/calendarApproval.core';

/** Scripts whose words are spelled with joiners: Arabic, Syriac, N'Ko, those of South Asia, Myanmar, Khmer and Mongolian. */
const JOINED_SCRIPTS: readonly (readonly [number, number])[] = [
    [0x0600, 0x077F], [0x07C0, 0x07FF], [0x0860, 0x0DFF], [0x1000, 0x109F], [0x1780, 0x18AF], [0xA8E0, 0xA8FF], [0xFB50, 0xFDFF], [0xFE70, 0xFEFC],
];
const LETTER = /^[\p{L}\p{M}]$/u;
/** What may follow a word that ends in a joiner. */
const WORD_END = /^(?:$|[\s!?,;)"'\u00BB\u060C\u061B\u061F\u0964]|[.:\u2026](?:\s|$))/;

const joinedLetter = (char: string | undefined): boolean => {
    const point = char?.codePointAt(0) ?? 0;
    return !!char && LETTER.test(char) && JOINED_SCRIPTS.some(([low, high]) => low <= point && point <= high);
};

function spells(chars: readonly string[], at: number): boolean {
    if (joinedLetter(chars[at - 1])) return joinedLetter(chars[at + 1]) || WORD_END.test(chars.slice(at + 1, at + 3).join(''));
    const next = chars[at + 1];
    // Two emoji joined into one picture.
    return chars[at] === '\u200D' && !!next && !visibleSourceCode(chars.slice(Math.max(0, at - 2), at + 2).join('')).endsWith(`[U+200D]${next}`);
}

/** `[U+200C]` or `[U+200D]` in place of each joiner that isn't part of how a word or an emoji is written. */
export function markJoiners(text: string): string {
    if (!/[\u200C\u200D]/.test(text)) return text;
    const chars = [...text];
    return chars.map((char, at) => ((char === '\u200C' || char === '\u200D') && !spells(chars, at) ? `[U+${char.codePointAt(0)!.toString(16).toUpperCase()}]` : char)).join('');
}
