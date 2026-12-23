// Copyright(C) 2026 Advanced Micro Devices, Inc. All rights reserved.
// SPDX-License-Identifier: MIT

import type { LiteElement, LiteNode } from '@mathjax/src/cjs/adaptors/lite/Element.js';

// Deeper or larger than any real formula: react-native-svg walks the tree on the native stack, one view per element.
const MAX_DEPTH = 128;
const MAX_ELEMENTS = 6000;

const COLOR = '(?:[a-z]+|#[0-9a-f]{3,8}|(?:rgb|hsl)a?\\([\\d\\s.,%/+-]*\\))';
const color = new RegExp(`^${COLOR}$`, 'i');
const number = /^-?[\d.]+(?:px)?$/;
const numbers = /^[-\d\s.,]*$/;
const word = /^[\w -]*$/;
const transform = /^(?:\s*(?:translate|scale|rotate|matrix)\([-\d\s.,]*\))*\s*$/;

/** What every drawn element may carry. MathJax's `data-*` notes are allowed too: nothing reads them. */
const COMMON: Record<string, RegExp> = {
    fill: color,
    stroke: color,
    'stroke-width': number,
    'stroke-linecap': word,
    'stroke-dasharray': numbers,
    transform,
    class: word,
    // \fcolorbox names its border here as well as drawing it.
    style: new RegExp(`^border: [\\d.]+(?:px|em) solid ${COLOR};$`, 'i'),
};
const BOX: Record<string, RegExp> = { x: number, y: number, width: number, height: number };

/** The elements MathJax draws glyphs, rules, frames and stretchy pieces with. Nothing here can name a file, a link or another element. */
const ELEMENTS: Record<string, Record<string, RegExp>> = {
    svg: { ...BOX, viewBox: numbers, preserveAspectRatio: word },
    g: {},
    path: { d: /^[MLHVCSQTAZ\d\s.,-]*$/i },
    rect: { ...BOX, rx: number, ry: number },
    line: { x1: number, y1: number, x2: number, y2: number },
    polygon: { points: numbers },
    ellipse: { cx: number, cy: number, rx: number, ry: number },
    text: { 'font-family': /^[\w\s,'-]*$/, 'font-size': number, 'font-style': word, 'font-weight': word },
};

const own = <T>(table: Record<string, T>, key: string): T | undefined => (Object.hasOwn(table, key) ? table[key] : undefined);

/** Whether every element, attribute and value is one MathJax needs, and the tree is small enough to draw. */
export function isSafeDrawing(nodes: readonly LiteNode[]): boolean {
    let elements = 0;
    const safe = (node: LiteNode, depth: number): boolean => {
        if (node.kind === '#text') return true;
        const allowed = own(ELEMENTS, node.kind);
        if (!allowed || depth > MAX_DEPTH || ++elements > MAX_ELEMENTS) return false;
        const { attributes, children } = node as LiteElement;
        for (const name of Object.keys(attributes)) {
            if (/^data-[\w-]+$/.test(name)) continue;
            const pattern = own(allowed, name) ?? own(COMMON, name);
            if (!pattern?.test(String(attributes[name]))) return false;
        }
        return children.every((child) => safe(child, depth + 1));
    };
    return nodes.every((node) => safe(node, 1));
}
