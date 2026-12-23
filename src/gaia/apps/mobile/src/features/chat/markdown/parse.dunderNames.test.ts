// Copyright(C) 2026 Advanced Micro Devices, Inc. All rights reserved.
// SPDX-License-Identifier: MIT

import type { Nodes } from 'mdast';

import { parseAnswer, parseFormatting } from './parse';

function collect(node: Nodes, type: string, out: string[] = []): string[] {
    if (node.type === type) out.push(textOf(node));
    if ('children' in node) node.children.forEach((c) => collect(c as Nodes, type, out));
    return out;
}

function textOf(node: Nodes): string {
    if ('value' in node) return String(node.value);
    return 'children' in node ? node.children.map((c) => textOf(c as Nodes)).join('') : '';
}

describe('names with underscores in an answer', () => {
    it('keeps a path with __init__.py whole', () => {
        const tree = parseAnswer('Error in src/gaia/__init__.py at line 3', false);
        expect(textOf(tree)).toContain('src/gaia/__init__.py');
        expect(collect(tree, 'strong')).toEqual([]);
    });

    it('keeps a bare __init__.py and __main__.py', () => {
        const tree = parseAnswer('Edit __init__.py and __main__.py.', false);
        expect(textOf(tree)).toContain('__init__.py and __main__.py');
        expect(collect(tree, 'strong')).toEqual([]);
    });

    it('keeps a Windows path with dunder names and a single-underscore name', () => {
        const tree = parseAnswer('See C:\\repo\\pkg\\__init__.py and a/_private_.txt', false);
        expect(textOf(tree)).toContain('\\pkg\\__init__.py');
        expect(textOf(tree)).toContain('a/_private_.txt');
        expect([...collect(tree, 'strong'), ...collect(tree, 'emphasis')]).toEqual([]);
    });

    it('still renders __bold__, **stars**, _italic_ and *more* as emphasis', () => {
        const tree = parseAnswer('A __bold phrase__, **stars**, _italic_ and *more*.', false);
        expect(collect(tree, 'strong')).toEqual(['bold phrase', 'stars']);
        expect(collect(tree, 'emphasis')).toEqual(['italic', 'more']);
    });

    it('keeps the names in a file and in formatting-only text', () => {
        const file = parseAnswer('Edit __init__.py now', false, true, true);
        expect(textOf(file)).toContain('__init__.py');
        const formatting = parseFormatting('Edit __init__.py and __bold__ here');
        expect(textOf(formatting)).toContain('__init__.py');
        expect(collect(formatting, 'strong')).toEqual(['bold']);
    });
});
