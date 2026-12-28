// Copyright(C) 2026 Advanced Micro Devices, Inc. All rights reserved.
// SPDX-License-Identifier: MIT

/** A badly formed answer must neither hold the app nor throw, and must lose none of its words. */

import type { Root } from 'mdast';

import { parseAnswer, parseFormatting } from './parse';

const fill = (unit: string, size: number) => unit.repeat(Math.ceil(size / unit.length)).slice(0, size);
/** `open` for the first half of the size, `close` for the second. */
const halves = (open: string, close: string) => (size: number) => fill(open, size / 2) + fill(close, size / 2);
const repeat = (unit: string) => (size: number) => fill(unit, size);

const SHAPES: readonly (readonly [name: string, make: (size: number) => string])[] = [
    ['unclosed bold', repeat('**a ')],
    ['emphasis that never pairs', repeat('*a_')],
    ['emphasis that only closes', repeat('a** ')],
    ['emphasis inside emphasis', halves('*a ', 'b* ')],
    ['escaped marks', repeat('a\\*\\* ')],
    ['unclosed underscores', repeat('_a ')],
    ['unclosed backticks', repeat('`a ')],
    ['escaped backticks', repeat('\\``')],
    ['a run of backticks', (size) => `a$${fill('`', size / 2)}${fill('a', size / 2)}`],
    ['open brackets', repeat('[a ')],
    ['open link addresses', repeat('](')],
    ['brackets that only close', repeat('a](')],
    ['link titles that never end', repeat('[a](b (')],
    ['dollars', repeat('$a_ ')],
    ['pipes', repeat('|')],
    ['lines of pipes', repeat('|a\n')],
    ['a broken table separator', (size) => `|a|b|\n|--x|\n${fill('|1|2|\n', size)}`],
    ['a row that stands for thousands of cells', (size) => `|${fill('a|', size / 3)}\n|${fill('-|', size / 3)}\n${fill('|a|\n', size / 3)}`],
    ['an unclosed code fence', (size) => `\`\`\`js\n${fill('x = 1\n', size)}`],
    ['lists nested on one line', repeat('- ')],
    ['numbers nested on one line', repeat('1. ')],
    ['quotes nested on one line', repeat('>')],
    ['lines that follow a list item unmarked', (size) => `- a\n${fill('b\n', size)}`],
    ['lines that follow a quote unmarked', (size) => `> a\n${fill('b\n', size)}`],
    ['an address and a run of marks', (size) => `http://a.b/${fill('.,', size)}x`],
    ['comments that never end', (size) => `x ${fill('<!--', size)}`],
    ['tags that never end', (size) => `x ${fill('<?', size)}`],
    ['a long run of spaces', (size) => `a${' '.repeat(size * 4)}b`],
    ['a long run of newlines', (size) => `a${'\n'.repeat(size * 4)}b`],
    ['one long line', repeat('hello ')],
];

// The GFM library itself grows a little faster than the text on these, so they are not timed.
const UNTIMED: typeof SHAPES = [
    ['open TeX parentheses', repeat('\\( a')],
    ['open TeX brackets', repeat('\\[ a')],
];

/** The words a tree holds, in order. */
function words(node: unknown): string {
    const { value, children } = node as { value?: string; children?: unknown[] };
    return value ?? (children ?? []).map(words).join(' ');
}

/** Processor time, which waiting for a busy machine doesn't add to: far above what any of these take now, and far below what they took when the cost grew with the square. */
const HOLD_MS = 5_000;

describe('a badly formed answer', () => {
    it.each(SHAPES)(
        'does not hold the app: %s',
        (_name, make) => {
            const text = make(60_000);
            const started = process.cpuUsage();
            parseAnswer(text, false);
            const { user, system } = process.cpuUsage(started);
            expect((user + system) / 1000).toBeLessThan(HOLD_MS);
        },
        600_000,
    );

    it.each([...SHAPES, ...UNTIMED])(
        'parses at every point as it arrives: %s',
        (_name, make) => {
            const text = make(6_000);
            for (let end = 500; end < text.length + 500; end += 500) {
                expect(() => parseAnswer(text.slice(0, end), true)).not.toThrow();
            }
            expect(() => parseFormatting(text)).not.toThrow();
        },
        600_000,
    );

    it.each(['- ', '1. ', '>'])('shows the end of text nested deeper than the parser can go: %s', (marker) => {
        expect(words(parseAnswer(`Before\n\n${marker.repeat(20_000)}end`, false))).toContain('end');
    });

    it('shows the tangled paragraph as written and formats the rest', () => {
        const tangle = '*a_'.repeat(20_000);
        const tree: Root = parseAnswer(`# Title\n\n${tangle}\n\nThe **end**.`, false);
        expect(tree.children.map((node) => node.type)).toEqual(['heading', 'paragraph', 'paragraph']);
        expect(words(tree.children[1])).toBe(tangle);
        expect(JSON.stringify(tree.children[2])).toContain('"strong"');
    });

    it('keeps every word of a line of 100,000 characters', () => {
        const line = fill('hello ', 100_000).trim();
        expect(words(parseAnswer(line, false))).toBe(line);
    });

    it('still takes tool-call JSON out, with the blank space before it', () => {
        const call = '{"tool": "search", "tool_args": {"q": "a"}}';
        expect(words(parseAnswer(`Looking.${' '.repeat(50)}${call}\n\n${call}Done.`, false))).toBe('Looking.Done.');
    });
});
