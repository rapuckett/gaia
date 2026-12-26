// Copyright(C) 2026 Advanced Micro Devices, Inc. All rights reserved.
// SPDX-License-Identifier: MIT

// Scripts that wrap between any two characters, so a break inside them splits no word.
const ANYWHERE = /[\p{Script=Han}\p{Script=Hiragana}\p{Script=Katakana}\p{Script=Thai}]/u;
const WORD_END = /[\p{L}\p{M}\p{N}]$/u;
const WORD_START = /^[\p{L}\p{M}\p{N}]/u;

/** The first laid-out line that ends inside a word, or -1 when every line breaks between words. */
export function splitLine(lines: readonly string[]): number {
    return lines.findIndex((line, i) => {
        const next = lines[i + 1];
        if (next === undefined || !WORD_END.test(line) || !WORD_START.test(next)) return false;
        return !ANYWHERE.test(line.slice(-1)) && !ANYWHERE.test(next.slice(0, 1));
    });
}
