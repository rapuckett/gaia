// Copyright(C) 2026 Advanced Micro Devices, Inc. All rights reserved.
// SPDX-License-Identifier: MIT

/** Columns of blanks inside a line before they are counted instead of drawn; a tab takes four. */
const INNER_COLUMNS = 10;
/** The same for a line's indent, which code uses freely. */
const INDENT_COLUMNS = 40;
/** Blank lines in a row before they are counted. */
const BLANK_LINES = 4;

const columns = (blanks: string) => [...blanks].reduce((sum, char) => sum + (char === '\t' ? 4 : 1), 0);
const counted = (blanks: string, from: number) => (columns(blanks) >= from ? `[\u2423 \u00d7${[...blanks].length}]` : blanks);

/** Whether a counted line has text of its own: neither blank nor only a count of blanks. */
export const hasText = (line: string): boolean => !/^(?:\[[\u21b5\u2423] \u00d7\d+\])?$/.test(line.trim());

/**
 * Counts long runs of blanks, `[␣ ×200]`, and of blank lines, `[↵ ×30]`, so text after them is neither pushed out of
 * view nor lost at a line's end. `diff` keeps each line's leading `+`, `-` or space out of its indent.
 */
export function countBlanks(text: string, diff = false): string {
    const out: string[] = [];
    let blank: string[] = [];
    const flush = () => {
        out.push(...(blank.length >= BLANK_LINES ? [`[\u21b5 \u00d7${blank.length}]`] : blank.map((line) => counted(line, INDENT_COLUMNS))));
        blank = [];
    };
    for (const line of text.split('\n')) {
        if (!line.trim()) {
            blank.push(line);
            continue;
        }
        flush();
        const sign = diff ? line.slice(0, 1) : '';
        const body = line.slice(sign.length);
        const indent = /^\s*/.exec(body)![0];
        out.push(sign + counted(indent, INDENT_COLUMNS) + body.slice(indent.length).replace(/\s+/g, (run) => counted(run, INNER_COLUMNS)));
    }
    flush();
    return out.join('\n');
}
