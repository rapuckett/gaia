// Copyright(C) 2026 Advanced Micro Devices, Inc. All rights reserved.
// SPDX-License-Identifier: MIT

/** Counts what is left to read of what an approval card asks about. */

/** What is still to be read: files while a list of them has names left, else drawn lines. */
export interface CardLeft { files: boolean; n: number }

/** Never counted: hidden words, a part on its way out, and GAIA's own rows, labels, notes and buttons. */
const NOT_A_LINE = [
    '.visually-hidden', '.is-exiting', '[aria-hidden="true"]', '.perm-card-below', '.perm-card-rest', '.perm-card-pair', '.perm-card-title',
    '.perm-card-tool-rows', '.perm-card-box-title', '.perm-card-change-label', '.perm-card-caption', '.perm-card-risk', '.perm-card-cut', '.perm-card-auto', 'button',
].join(', ');
const OWN_BOX = 'pre, .perm-card-diff';
/** The width of a monospaced letter, in ems, and of the widest signs, which take two. */
const LETTER_EM = 0.62;

/** What a collapsed preview puts on its box: how many lines it leaves out, and the length of the longest of them. */
export function linesLeftOut(lines: string[], shown: number): { 'data-rest'?: number; 'data-rest-long'?: number } {
    const rest = lines.slice(shown);
    if (!rest.length) return {};
    // Anything but plain letters may be drawn wider: a tab as up to eight, another sign as two.
    const long = rest.reduce((most, line) => Math.max(most, line.length + 7 * (line.match(/\t/g)?.length ?? 0) + (line.match(/[^\t\x20-\x7e]/g)?.length ?? 0)), 0);
    return { 'data-rest': rest.length, 'data-rest-long': long };
}

/** The lines a collapsed preview leaves out, or null where one of them could wrap, so that nobody can count them. */
function leftOut(box: HTMLElement): number | null {
    const rest = Number(box.dataset.rest ?? 0);
    if (!rest) return 0;
    const style = getComputedStyle(box);
    const room = box.clientWidth - 2 * Math.max(10, parseFloat(style.paddingLeft) || 0);
    return Number(box.dataset.restLong) * LETTER_EM * (parseFloat(style.fontSize) || 12) > room ? null : rest;
}

/** The lines of a scrolling text box that lie under the view's edge or the box's own. */
function boxLines(box: HTMLElement, bottom: number): number {
    const style = getComputedStyle(box);
    const own = box.getBoundingClientRect();
    const shown = Math.max(0, Math.min(box.clientHeight, bottom - own.top));
    const above = parseFloat(style.paddingTop) || 0;
    const read = Math.max(above, box.scrollTop + shown);
    const hidden = box.scrollHeight - read - (parseFloat(style.paddingBottom) || 0);
    const line = parseFloat(style.lineHeight) || (parseFloat(style.fontSize) || 12) * 1.4;
    return Math.max(0, Math.ceil(hidden / line - 0.25));
}

/** Counts what is under `bottom` in the card's body, a collapsed preview's other lines with it. Null where that can't be counted. */
export function cardLeft(body: Element, bottom: number): CardLeft | null {
    let files = 0;
    const list = body.querySelector('.perm-files');
    const edge = list ? Math.min(bottom, list.getBoundingClientRect().bottom) : bottom;
    if (list) {
        for (const path of list.querySelectorAll('.perm-path')) if (path.getBoundingClientRect().bottom > edge + 1) files += 1;
    }
    if (files) return { files: true, n: files };
    // A closed file's text is not drawn, so nobody can count it.
    if (list?.querySelector('.perm-file[aria-expanded="false"]')) return null;
    let n = 0;
    for (const box of body.querySelectorAll<HTMLElement>(OWN_BOX)) {
        if (box.closest(NOT_A_LINE)) continue;
        const rest = leftOut(box);
        if (rest === null) return null;
        n += rest + boxLines(box, list?.contains(box) ? edge : bottom);
    }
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
