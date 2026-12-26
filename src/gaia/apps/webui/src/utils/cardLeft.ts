// Copyright(C) 2026 Advanced Micro Devices, Inc. All rights reserved.
// SPDX-License-Identifier: MIT

/** Counts what an approval card still holds under the edge of its view. */

/** What is still to be read: files while a list of them has names left, else drawn lines. */
export interface CardLeft { files: boolean; n: number }

/** Never read as a line of the card: hidden words, a part on its way out, and a box's own count. */
const NOT_A_LINE = '.visually-hidden, .is-exiting, .perm-card-below, [aria-hidden="true"]';
const OWN_BOX = 'pre, .perm-card-diff';

/** The lines of a scrolling text box that lie under the view's edge or the box's own. */
function boxLines(box: HTMLElement, bottom: number): number {
    const style = getComputedStyle(box);
    const own = box.getBoundingClientRect();
    const shown = Math.max(0, Math.min(box.clientHeight, bottom - own.top));
    const hidden = box.scrollHeight - box.scrollTop - shown - (parseFloat(style.paddingBottom) || 0);
    const line = parseFloat(style.lineHeight) || (parseFloat(style.fontSize) || 12) * 1.4;
    return Math.max(0, Math.ceil(hidden / line - 0.25));
}

/** Counts what is under `bottom` in the card's body. `spoken` boxes say how much more they hold themselves. */
export function cardLeft(body: Element, bottom: number, spoken: (box: Element) => boolean): CardLeft {
    let files = 0;
    const list = body.querySelector('.perm-files');
    if (list) {
        const edge = Math.min(bottom, list.getBoundingClientRect().bottom);
        for (const path of list.querySelectorAll('.perm-path')) if (path.getBoundingClientRect().bottom > edge + 1) files += 1;
    }
    if (files) return { files: true, n: files };
    let n = 0;
    for (const box of body.querySelectorAll<HTMLElement>(OWN_BOX)) if (!spoken(box)) n += boxLines(box, bottom);
    const drawn: DOMRect[] = [];
    const walker = document.createTreeWalker(body, NodeFilter.SHOW_TEXT);
    const range = document.createRange();
    for (let node = walker.nextNode(); node; node = walker.nextNode()) {
        const owner = node.parentElement;
        if (!owner || !node.textContent?.trim() || owner.closest(OWN_BOX) || owner.closest('.perm-files') || owner.closest(NOT_A_LINE)) continue;
        range.selectNodeContents(node);
        for (const rect of range.getClientRects?.() ?? []) if (rect.width > 0 && rect.bottom > bottom + 1) drawn.push(rect);
    }
    // Words side by side are one line, whatever their sizes.
    let middle = -Infinity;
    for (const rect of drawn.sort((a, b) => a.top - b.top)) {
        if (rect.top < middle) continue;
        n += 1;
        middle = (rect.top + rect.bottom) / 2;
    }
    return { files: false, n };
}
