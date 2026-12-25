// Copyright(C) 2026 Advanced Micro Devices, Inc. All rights reserved.
// SPDX-License-Identifier: MIT

/**
 * Remark plugin: keep an amount like "$5" or "5$" as written beside right-to-left text.
 *
 * The sign is a neutral character, so next to Arabic or Hebrew it can flip to the
 * other side of its number. In a paragraph that has such text, each amount is wrapped
 * in a left-to-right `<bdi>`. Paragraphs without it, code and maths are untouched.
 */

interface MdNode {
    type: string;
    value?: string;
    children?: MdNode[];
    data?: { hName: string; hProperties: Record<string, string> };
}

const RTL_LETTER_RE = /[\u0590-\u08FF\uFB1D-\uFDFF\uFE70-\uFEFF]/;
const AMOUNT_RE = /\$\d[\d.,]*|\d[\d.,]*\$/g;
const BLOCKS = new Set(['paragraph', 'heading', 'tableCell']);

function hasRtl(node: MdNode): boolean {
    if (node.type === 'text') return RTL_LETTER_RE.test(node.value ?? '');
    return !!node.children?.some(hasRtl);
}

function isolateAmounts(node: MdNode): void {
    if (!node.children) return;
    const out: MdNode[] = [];
    for (const child of node.children) {
        if (child.type !== 'text' || typeof child.value !== 'string') {
            isolateAmounts(child);
            out.push(child);
            continue;
        }
        let at = 0;
        for (const match of child.value.matchAll(AMOUNT_RE)) {
            if (match.index > at) out.push({ type: 'text', value: child.value.slice(at, match.index) });
            out.push({
                type: 'currency',
                data: { hName: 'bdi', hProperties: { dir: 'ltr' } },
                children: [{ type: 'text', value: match[0] }],
            });
            at = match.index + match[0].length;
        }
        out.push(at === 0 ? child : { type: 'text', value: child.value.slice(at) });
    }
    node.children = out;
}

function walk(node: MdNode): void {
    if (BLOCKS.has(node.type) && hasRtl(node)) {
        isolateAmounts(node);
        return;
    }
    node.children?.forEach(walk);
}

export default function remarkCurrency() {
    return (tree: MdNode) => walk(tree);
}
