// Copyright(C) 2026 Advanced Micro Devices, Inc. All rights reserved.
// SPDX-License-Identifier: MIT

import { cutAlign, splitLine, wordTooWide } from './wholeWords';

describe('splitLine', () => {
    it.each([
        [['Summari', 'ze'], 0],
        [['Fix the ', 'printer'], -1],
        [['a well-', 'known path'], -1],
        [['one ', 'Antidisestabl', 'ishment'], 1],
        [['比较两份', '合同'], -1],
        [['Compare'], -1],
    ])('%j', (lines, index) => {
        expect(splitLine(lines)).toBe(index);
    });
});

describe('wordTooWide', () => {
    /** A box 100 wide whose text sits in the nodes `parts`, each character 10 wide. */
    const box = (...parts: string[]) => {
        const nodes = parts.map((textContent) => ({ textContent }));
        let next = 0;
        let from = 0;
        let to = 0;
        const before = (node: unknown) => parts.slice(0, nodes.indexOf(node as (typeof nodes)[number])).join('').length;
        return {
            clientWidth: 100,
            ownerDocument: {
                createTreeWalker: () => ({ nextNode: () => nodes[next++] ?? null }),
                createRange: () => ({
                    setStart: (node: unknown, offset: number) => (from = before(node) + offset),
                    setEnd: (node: unknown, offset: number) => (to = before(node) + offset),
                    getBoundingClientRect: () => ({ width: (to - from) * 10 }),
                }),
            },
        } as unknown as Element;
    };

    it.each([
        [['Which folder should they go in'], false],
        [['Antidisestablishment'], true],
        [['Antidis', 'establishment'], true],
        [['比较两份合同比较两份合同比较两份合同'], false],
    ])('%j', (parts, wide) => {
        expect(wordTooWide(box(...parts))).toBe(wide);
    });
});

describe('cutAlign', () => {
    const box = (scrollHeight: number, direction: string, textAlign: string) => ({ scrollHeight, clientHeight: 100, ownerDocument: { defaultView: { getComputedStyle: () => ({ direction, textAlign }) } } }) as unknown as Element;

    it.each([
        ['cut left-to-right text aligned right', box(200, 'ltr', 'right'), 'left'],
        ['cut right-to-left text aligned left', box(200, 'rtl', 'left'), 'right'],
        ['cut text aligned to its start', box(200, 'ltr', 'left'), null],
        ['text that fits', box(100, 'ltr', 'right'), null],
    ])('%s', (_what, node, align) => {
        expect(cutAlign(node)).toBe(align);
    });
});
