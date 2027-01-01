// Copyright(C) 2026 Advanced Micro Devices, Inc. All rights reserved.
// SPDX-License-Identifier: MIT

import type { Root } from 'mdast';

import { createStreamParser, parseAnswer } from './parse';

const ANSWERS: [string, string][] = [
    ['paragraphs and headings', 'One\ntwo\n\n# Title\nthree\n\nFour\n===\n\nFive\n---\n\n#tag and\n## real\n\nlast'],
    ['lists', '- a\n- b\n\n  more b\n\n- c\n\ntext\n\n1. one\n2. two\n\n   deep\n\n      code\n3. three\n\nend\n\n* x\n+ y\n\n- [ ] todo\n- [x] done\n'],
    ['a list after a paragraph', 'Steps:\n1. one\n\n2. two\n\n10) ten\n\nAfter 2. not a list\n2. nor this\n'],
    ['quotes', '> a\n> b\nlazy\n\n> c\n>\n> - d\n>   e\n\nout\n> in\n'],
    ['code', 'Run:\n```python\nx = 1\n\n# no heading\n- no list\n```\nthen\n\n    indented\n\n    still\n\nend\n\n~~~\nopen\n\nnever closed'],
    ['tables', 'Intro\n\n| a | b |\n|---|---|\n| 1 | **2** |\n| 3 | `4` |\n\nafter\n\n| not | a table |\n\nx | y\n--|--\n1 | 2\nplain\n\nend'],
    ['maths', 'So $$a+b$$ and \\(c\\).\n\n$$\nx^2\n\ny\n$$\n\nthen \\[\nz\n\\]\n\nIt costs $5 and $10.\n\n$$\nopen'],
    ['html', 'a\n\n<div>\n\nin\n\n</div>\n\n<!-- a\n\ncomment -->\n\nb <b>c</b>\n\n<details>\n<summary>s</summary>\n\nd\n</details>\n'],
    ['definitions', 'See [docs] and a note[^1].\n\nMore text.\n\n[docs]: https://example.com\n\n[^1]: The note.\n\nEnd [docs].'],
    ['names and paths', 'Use __init__ in C:\\Users\\me\\_x_\\y.\n\n**bold\n\nnot** closed *a\n\n***\n\n___\n\nend\\\nbreak  \nhard'],
    ['line ends', 'one\r\n\r\ntwo\r\n- a\r\n- b\r\n\r\nthree\rfour\n\nfive'],
    ['thinking and tool calls', '<think>hm\n\nso</think>Answer\n\n{"tool": "read_file", "tool_args": {"path": "a"}}\n\nIt says:\n\n- this\n'],
    ['blank lines', '\n\n  \n\na\n \t\n\nb\n\n\n\n  c\n   \n    d\n'],
    ['nested lists', '- a\n  - b\n    1. c\n\n       c more\n    2. d\n\n  - e\n- f\n\n\n- g\n\n    h\n\n  > i\n\nj\n   - k\n'],
    ['a fence in a list, never closed', '1. Run\n\n   ```sh\n   ls\n\n   cd\n2. Then\n\n```js\nlet a;\n\n# b\n| c |\n'],
    ['underlines', 'One\ntwo\n\nThree\n-\n\nFour\n= \n\n- five\n---\n\n> six\n===\n\nseven\n\n---\n\neight\n-- \n'],
    ['Arabic', 'مرحبا **بك** في `GAIA`.\n\n## العنوان\n\n- أول\n- ثان\n\n١. ثالث\n\n| اسم | عمق |\n|---|---|\n| ا | ٣ |\n\nانتهى'],
    ['emoji', 'Hi 😀 there 👩‍👩‍👧 **x😀**\n\n😀\n\n- 👍🏽 yes\n- 🇩🇪\n\n| 😀 | b |\n|---|---|\n| 1 | 😀 |\n\n```\n😀\n```\n'],
    ['a formula under a paragraph, then more on its line', 'We get\n$$E=mc^2$$.\n\nend'],
    ['a bracketed formula under a paragraph', 'We get\n\\[x\\] here\n\nend'],
    ['a fence under a paragraph', 'Steps:\n```i\nfoo\n```\nmore'],
    ['a fence under a list', '- a\n```i\nfoo\n```\nmore'],
    ['a table under a paragraph whose second row turns out too wide', 'Intro\n| a | b |\n|---|---|---|\n| 1 | 2 |\n\nend'],
];

/** What ends the samples that stop inside a fence or a formula, which would swallow everything after them. */
const CLOSERS: Record<string, string> = { code: '\n~~~\n', maths: '\n$$\n', 'a fence in a list, never closed': '```\n' };

/** The same numbers on every run. */
function numbers(seed: number): () => number {
    let at = seed;
    return () => (at = (at * 48271) % 2147483647) / 2147483647;
}

/** The tree without positions: a kept block was parsed from its own part of the text. */
const plain = (tree: Root): unknown => JSON.parse(JSON.stringify(tree, (key, value: unknown) => (key === 'position' ? undefined : value)));

describe('the parser of a streaming answer', () => {
    it.each(ANSWERS)('reads %s as the whole answer is read, after every character', (_name, answer) => {
        const parse = createStreamParser();
        for (let end = 1; end <= answer.length; end++) {
            const text = answer.slice(0, end);
            expect({ text, tree: plain(parse(text)) }).toEqual({ text, tree: plain(parseAnswer(text, true)) });
        }
    });

    it.each(Array.from({ length: 30 }, (_, i) => i + 1))('reads a long mix of them in pieces cut anywhere (%i)', (seed) => {
        const next = numbers(seed * 7919);
        // Those two are read whole by either parser, and would make the rest of the mix so too.
        const parts = ANSWERS.filter(([name]) => name !== 'definitions' && name !== 'line ends').map(([name, text]) => text + (CLOSERS[name] ?? ''));
        const answer = Array.from({ length: 12 }, () => parts[Math.floor(next() * parts.length)] + ['\n\n', '\n', ''][Math.floor(next() * 3)]).join('');
        const parse = createStreamParser();
        for (let end = 0; end < answer.length; ) {
            end = Math.min(answer.length, end + 1 + Math.floor(next() * 60));
            const text = answer.slice(0, end);
            expect({ text, tree: plain(parse(text)) }).toEqual({ text, tree: plain(parseAnswer(text, true)) });
        }
    });

    it('starts over when text after the kept blocks is replaced', () => {
        const parse = createStreamParser();
        for (const text of ['Here:\n- a\n- b', 'Here:\nwe go']) expect({ text, tree: plain(parse(text)) }).toEqual({ text, tree: plain(parseAnswer(text, true)) });
    });

    it('keeps the finished blocks as they are, and starts over for another text', () => {
        const parse = createStreamParser();
        const first = parse('One\n\nTwo\n\nThree').children;
        const next = parse('One\n\nTwo\n\nThree and more').children;
        expect(next[0]).toBe(first[0]);
        expect(next[1]).toBe(first[1]);
        expect(next[2]).not.toBe(first[2]);
        expect(plain(parse('Other\n\ntext'))).toEqual(plain(parseAnswer('Other\n\ntext', true)));
    });
});
