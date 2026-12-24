// Copyright(C) 2026 Advanced Micro Devices, Inc. All rights reserved.
// SPDX-License-Identifier: MIT

import { describe, expect, it } from 'vitest';
import { bidiRuns, fileRunStyle, type RunStyle } from '../bidiRuns.core';

/**
 * The words as a reader meets them in a left-to-right line where each run is
 * isolated: runs keep source order, and an RTL run's own words read right to left.
 */
function readingOrder(text: string, style: RunStyle): string[] {
    return bidiRuns(text, style).flatMap((run) => {
        const words = run.text.split(/\s+/).filter(Boolean);
        return run.kind === 'rtl' ? words.reverse() : words;
    });
}

const rtlRuns = (text: string, style: RunStyle) => bidiRuns(text, style).filter((r) => r.kind === 'rtl').map((r) => r.text);

describe('bidiRuns, code', () => {
    const cases: Array<[string, string[]]> = [
        ['"\u05D0" && "\u05D1"', ['\u05D0', '\u05D1']],
        ['cp \u05D0 \u05D1', ['\u05D0', '\u05D1']],
        ['mv \u0645\u0644\u0641\u0661 \u0645\u0644\u0641\u0662', ['\u0645\u0644\u0641', '\u0645\u0644\u0641']],
        ['/home/you/\u0645\u0633\u062A\u0646\u062F\u0627\u062A/\u062A\u0642\u0627\u0631\u064A\u0631/q1.csv', ['\u0645\u0633\u062A\u0646\u062F\u0627\u062A', '\u062A\u0642\u0627\u0631\u064A\u0631']],
        ['\u05D01 \u05D12', ['\u05D0', '\u05D1']],
    ];
    for (const [text, words] of cases) {
        it(`isolates every RTL word of ${JSON.stringify(text)} on its own`, () => {
            const runs = bidiRuns(text, 'code');
            expect(runs.map((r) => r.text).join('')).toBe(text);
            expect(rtlRuns(text, 'code')).toEqual(words);
            // No neutral, digit or space is ever absorbed into an RTL run.
            for (const run of runs.filter((r) => r.kind === 'rtl')) expect(run.text).not.toMatch(/[\s\p{P}\p{S}\p{N}]/u);
        });
    }

    it('reads `"א" && "ב"` and `cp א ב` in source order', () => {
        expect(readingOrder('"\u05D0" && "\u05D1"', 'code')).toEqual(['"', '\u05D0', '" && "', '\u05D1', '"'].flatMap((w) => w.split(' ')));
        expect(readingOrder('cp \u05D0 \u05D1', 'code')).toEqual(['cp', '\u05D0', '\u05D1']);
    });

    it('keeps Arabic-Indic digits in their own run after the word', () => {
        expect(bidiRuns('mv \u0645\u0644\u0641\u0661 \u0645\u0644\u0641\u0662', 'code')).toEqual([
            { text: 'mv ', kind: 'plain' },
            { text: '\u0645\u0644\u0641', kind: 'rtl' },
            { text: '\u0661', kind: 'digits' },
            { text: ' ', kind: 'plain' },
            { text: '\u0645\u0644\u0641', kind: 'rtl' },
            { text: '\u0662', kind: 'digits' },
        ]);
    });

    it('reads a path with RTL folders in source order', () => {
        const path = 'C:\\\u05EA\u05D9\u05E7\u05D9\u05DD\\\u05D3\u05D5\u05D7\u05D5\u05EA\\x.txt';
        expect(rtlRuns(path, 'code')).toEqual(['\u05EA\u05D9\u05E7\u05D9\u05DD', '\u05D3\u05D5\u05D7\u05D5\u05EA']);
    });

    it('keeps marks and joiners inside the word they belong to', () => {
        expect(rtlRuns('echo \u0628\u0650\u0633\u0652\u0645\u200C\u0627 x', 'code')).toEqual(['\u0628\u0650\u0633\u0652\u0645\u200C\u0627']);
    });

    it('leaves text with no RTL letters as one plain run', () => {
        expect(bidiRuns('ls -la ~/Downloads', 'code')).toEqual([{ text: 'ls -la ~/Downloads', kind: 'plain' }]);
        expect(bidiRuns('', 'code')).toEqual([]);
    });

    it('treats Arabic punctuation as a sign of its own that ends a word', () => {
        expect(bidiRuns('\u0623\u0648\u0644\u060C\u062B\u0627\u0646', 'code')).toEqual([
            { text: '\u0623\u0648\u0644', kind: 'rtl' },
            { text: '\u060C', kind: 'sign' },
            { text: '\u062B\u0627\u0646', kind: 'rtl' },
        ]);
    });
});

describe('bidiRuns, prose', () => {
    it('keeps a sentence of RTL words separated by spaces as one run', () => {
        const sentence = '\u0627\u062C\u062A\u0645\u0627\u0639 \u0627\u0644\u0641\u0631\u064A\u0642 \u0627\u0644\u0623\u0633\u0628\u0648\u0639\u064A';
        expect(bidiRuns(sentence, 'prose')).toEqual([{ text: sentence, kind: 'rtl' }]);
        expect(bidiRuns(`Re: ${sentence}`, 'prose')).toEqual([{ text: 'Re: ', kind: 'plain' }, { text: sentence, kind: 'rtl' }]);
    });

    it('keeps a sentence with a comma and a number as one run', () => {
        // "The meeting, on the 10th, at the office"
        const sentence = '\u0627\u0644\u0627\u062C\u062A\u0645\u0627\u0639\u060C \u064A\u0648\u0645 10\u060C \u0641\u064A \u0627\u0644\u0645\u0643\u062A\u0628';
        expect(bidiRuns(sentence, 'prose')).toEqual([{ text: sentence, kind: 'rtl' }]);
        expect(bidiRuns(`${sentence}.`, 'prose')).toEqual([{ text: sentence, kind: 'rtl' }, { text: '.', kind: 'plain' }]);
    });

    it('keeps a phrase whole across numbers and symbols, but not past its last RTL word', () => {
        expect(rtlRuns('x = \u0639 10 - 3', 'prose')).toEqual(['\u0639']);
        expect(rtlRuns('\u05D01 \u05D12', 'prose')).toEqual(['\u05D01 \u05D1']);
    });

    it('would join the words of a command, which is why commands use code', () => {
        expect(rtlRuns('cp \u05D0 \u05D1', 'prose')).toEqual(['\u05D0 \u05D1']);
        expect(rtlRuns('"\u05D0" && "\u05D1"', 'prose')).toEqual(['\u05D0" && "\u05D1']);
    });

    it('does not hold the spaces after its last word', () => {
        expect(bidiRuns('\u05D0 \u05D1  end', 'prose')).toEqual([{ text: '\u05D0 \u05D1', kind: 'rtl' }, { text: '  end', kind: 'plain' }]);
    });
});

describe('fileRunStyle', () => {
    it.each([
        ['notes.md', 'x', 'prose'],
        ['C:\\Users\\you\\Report.TXT', 'x', 'prose'],
        ['data.csv', 'x', 'prose'],
        ['a.py', 'x', 'code'],
        ['config.yaml', 'x', 'code'],
        ['deploy', '#!/bin/sh\necho', 'code'],
        ['notes.md', '#!/usr/bin/env python\n', 'code'],
        ['Makefile', 'all:', 'code'],
        ['.md', 'x', 'code'],
    ] as const)('%s reads as %s', (path, content, style) => {
        expect(fileRunStyle(path, content)).toBe(style);
    });
});
