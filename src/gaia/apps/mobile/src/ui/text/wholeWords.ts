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

/** A run that wraps only at spaces. */
const RUN = /[^\s\p{Script=Han}\p{Script=Hiragana}\p{Script=Katakana}\p{Script=Thai}]+/gu;

/** Whether a word drawn in `box` (a DOM node) is wider than it. The box's own scroll width can't say: right-to-left, it also counts where left-to-right text is clipped. */
export function wordTooWide(box: Element): boolean {
    const walker = box.ownerDocument.createTreeWalker(box, 4 /* NodeFilter.SHOW_TEXT */);
    const nodes: { node: Node; start: number }[] = [];
    let text = '';
    for (let node = walker.nextNode(); node; node = walker.nextNode()) {
        nodes.push({ node, start: text.length });
        text += node.textContent ?? '';
    }
    const at = (offset: number) => nodes.findLast((n) => n.start <= offset) ?? nodes[0];
    const range = box.ownerDocument.createRange();
    return [...text.matchAll(RUN)].some((word) => {
        const from = at(word.index);
        const to = at(word.index + word[0].length - 1);
        range.setStart(from.node, word.index - from.start);
        range.setEnd(to.node, word.index + word[0].length - to.start);
        return range.getBoundingClientRect().width > box.clientWidth + 1;
    });
}

/** Where a cut `box` must align for its "…" to show: the web draws it past the edge of text aligned to its end. Null when it needs no change. */
export function cutAlign(box: Element): 'left' | 'right' | null {
    if (box.scrollHeight <= box.clientHeight + 1) return null;
    const style = box.ownerDocument.defaultView?.getComputedStyle(box);
    const start = style?.direction === 'rtl' ? 'right' : 'left';
    return style && (style.textAlign === 'left' || style.textAlign === 'right') && style.textAlign !== start ? start : null;
}
