// Copyright(C) 2026 Advanced Micro Devices, Inc. All rights reserved.
// SPDX-License-Identifier: MIT

import { useCallback, useEffect, useLayoutEffect, useRef, useState, type RefObject } from 'react';

/** What is being approved, the most telling first: the block that holds it, and the part of it read first. */
const SUBJECTS: Array<[string, string]> = [
    ['[data-testid="perm-image-question"]', ':scope [data-testid="perm-image-asked"]'],
    ['.perm-card-run', ':scope .perm-card-run'],
    // A saved file's path says where it goes, so it is read before the text.
    ['.perm-card-change', ':scope > .perm-card-detail'],
    ['.perm-files', ':scope .perm-files li'],
    ['[data-testid="perm-other-args"]', ':scope [data-testid="perm-other-args"] dd'],
    ['.perm-card-facts', ':scope .perm-card-facts dd'],
    ['.perm-card-exact', ':scope .perm-card-exact'],
    ['.perm-card-command', ':scope .perm-card-command'],
];

/** What leads a small card, above what it lists. */
const LEADS = ['[data-testid="perm-row-tool"]', '.perm-card-cut, .perm-card-auto, .perm-card-risk, .perm-card-question, [data-testid="perm-real-path"]', '[data-testid="perm-recipients"] dd', '.perm-card-place'];

/** A larger window than this keeps every answer pinned, whatever it holds. */
const NARROW_OR_SHORT = '(max-width: 600px), (max-height: 700px)';
/** A window so small that only Allow and Deny are pinned, whatever the card holds. */
const SMALL_WINDOW = '(max-width: 360px) and (max-height: 600px)';
/** A scrolling edge's fade, which the line that must be read stays clear of. */
const FADE_PX = 24;
/** A file list keeps about two names however little room there is. */
const FILES_FLOOR_PX = 96;
/** A heading taller than this many lines scrolls with the body instead of holding its top. */
const PINNED_TITLE_LINES = 3;

const px = (value: string) => parseFloat(value) || 0;

/** The bottom of an element's first drawn line from the top of the body's content, wherever anything is scrolled to. */
function firstLineBottom(el: Element, body: HTMLElement): number {
    const node = document.createTreeWalker(el, NodeFilter.SHOW_TEXT, {
        acceptNode: (n) => (n.textContent?.trim() ? NodeFilter.FILTER_ACCEPT : NodeFilter.FILTER_REJECT),
    }).nextNode();
    if (!node) return 0;
    const range = document.createRange();
    range.selectNodeContents(node);
    const line = range.getClientRects?.()[0];
    if (!line) return 0;
    let scrolled = 0;
    for (let box: Element | null = el; box && box !== body.parentElement; box = box.parentElement) scrolled += box.scrollTop;
    return line.bottom - body.getBoundingClientRect().top + scrolled;
}

/** The room the card needs, with every answer pinned, to show the first line of what is approved. */
function neededRoom(card: HTMLElement, body: HTMLElement): number {
    const text = body.querySelector('.perm-card-text');
    const found = SUBJECTS.find(([block]) => text?.querySelector(block));
    const subject = found && text?.querySelector(found[1]);
    if (!subject) return 0;
    const first = [subject, ...LEADS.map((selector) => text!.querySelector(selector))];
    const read = Math.max(...first.map((el) => (el ? firstLineBottom(el, body) : 0)));
    const style = getComputedStyle(card);
    const gap = px(style.rowGap);
    let pinned = px(style.paddingTop) + px(style.paddingBottom) + px(style.borderTopWidth) + px(style.borderBottomWidth);
    for (const row of card.children) {
        // The body itself, its caption, and the countdown's row, which a crowded card moves to the body's top.
        if (!(row instanceof HTMLElement) || row === body || row.matches('.perm-card-slot, .perm-card-option, .perm-card-line')) continue;
        const { position, display } = getComputedStyle(row);
        if (position !== 'absolute' && display !== 'none') pinned += row.offsetHeight + gap;
    }
    // "Keep for every chat" by its words' height: the box around them may still be growing in.
    const label = card.querySelector<HTMLElement>(':scope > .perm-card-option .perm-card-everywhere');
    if (label) pinned += label.offsetHeight + gap;
    const line = card.querySelector<HTMLElement>(':scope > .perm-card-line');
    const whole = body.scrollHeight + (line ? line.offsetHeight + gap : 0);
    const caption = card.querySelector<HTMLElement>('.perm-card-scroll-size')?.offsetHeight ?? 0;
    return pinned + Math.min(whole, read + FADE_PX + caption + gap);
}

/** Shrinks a long file list, so that what an answer covers stays in view under it. */
function fitFiles(body: HTMLElement, small: boolean): void {
    const list = body.querySelector<HTMLElement>('.perm-files');
    if (!list) return;
    const scrolled = list.scrollTop;
    list.style.maxHeight = '';
    const cover = small ? null : body.querySelector('.perm-files-covers');
    const under = cover ? cover.getBoundingClientRect().bottom - body.getBoundingClientRect().top + body.scrollTop : 0;
    const over = under + FADE_PX - body.clientHeight;
    if (body.clientHeight > 0 && over > FADE_PX && list.offsetHeight > FILES_FLOOR_PX) {
        list.style.maxHeight = `${Math.max(FILES_FLOOR_PX, list.offsetHeight - over)}px`;
    }
    list.scrollTop = scrolled;
}

/** How many lines a button's words are drawn on. */
function labelLines(button: Element): number {
    const range = document.createRange();
    range.selectNodeContents(button);
    const tops: number[] = [];
    for (const { top, height } of range.getClientRects?.() ?? []) {
        if (height > 1 && !tops.some((seen) => Math.abs(seen - top) < 6)) tops.push(top);
    }
    return tops.length;
}

/** Stacks a small card's two answers where side by side either label would need a third line. */
function fitAnswers(card: HTMLElement): void {
    const row = card.querySelector<HTMLElement>('.perm-card-actions');
    if (!row) return;
    // Measured only when the width or the words change: unstacking to look would move a scrolled body.
    const drawn = `${card.hasAttribute('data-compact')} ${row.clientWidth} ${row.textContent}`;
    if (row.dataset.drawn === drawn) return;
    row.dataset.drawn = drawn;
    row.removeAttribute('data-stack');
    if (card.hasAttribute('data-compact')) row.toggleAttribute('data-stack', [...row.children].some((button) => labelLines(button) > 2));
}

/** Whether the card pins only Allow and Deny, and fits what scrolls to how it is drawn now. */
function arrange(card: HTMLElement): boolean {
    const body = card.querySelector<HTMLElement>('.perm-card-head');
    const title = body?.querySelector<HTMLElement>('.perm-card-title');
    if (!body || !title) return false;
    // A transition still running would be measured part way.
    for (const running of card.getAnimations?.({ subtree: true }) ?? []) {
        if (running instanceof CSSTransition) running.finish();
    }
    const small = card.hasAttribute('data-compact');
    fitAnswers(card);
    // What the full layout needs can only be measured while it is drawn, so it is remembered for the width.
    if (!small) {
        card.dataset.needs = String(neededRoom(card, body));
        card.dataset.needsAt = String(card.offsetWidth);
    }
    const line = px(getComputedStyle(title).lineHeight);
    const loose = small || (line > 0 && title.offsetHeight > line * PINNED_TITLE_LINES + 2);
    body.toggleAttribute('data-loose', loose);
    // A pinned heading covers the body's top: the fade and a focused row start below it.
    body.style.setProperty('--perm-pinned', loose ? '0px' : `${title.offsetHeight}px`);
    body.style.scrollPaddingTop = loose ? '' : `${title.offsetHeight + FADE_PX}px`;
    fitFiles(body, small);
    if (window.matchMedia?.(SMALL_WINDOW)?.matches) return true;
    // At a new width the full layout is drawn again, to be measured.
    if (small && card.dataset.needsAt !== String(card.offsetWidth)) return false;
    const room = parseFloat(getComputedStyle(card).maxHeight);
    return !!window.matchMedia?.(NARROW_OR_SHORT)?.matches && room > 0 && room < Number(card.dataset.needs);
}

/** Marks each scroll edge with more past it, and says whether the card's own caption is wanted. */
function edges(card: HTMLElement): boolean {
    const body = card.querySelector<HTMLElement>('.perm-card-head');
    if (!body) return false;
    // The caption's own room counts as the body's, so showing or closing it can't change the answer.
    const caption = card.querySelector<HTMLElement>('.perm-card-slot');
    const spare = caption ? caption.offsetHeight + px(getComputedStyle(card).rowGap) : 0;
    let more = body.scrollHeight - body.clientHeight - spare - body.scrollTop > 1;
    for (const box of card.querySelectorAll<HTMLElement>('.perm-card-head, .perm-files, pre, .perm-card-diff')) {
        const below = box.scrollHeight - box.clientHeight - box.scrollTop > 1;
        box.toggleAttribute('data-more-above', box.clientHeight > 0 && box.scrollTop > 1);
        box.toggleAttribute('data-more-below', below);
        // A command box counts its own lines; any other box with more has only this caption.
        if (below && box !== body && !box.matches('.perm-card-run')) more = true;
    }
    card.toggleAttribute('data-page-hint', more);
    return more;
}

/**
 * Keeps an approval card readable in the room it has. Its answers stay put and the body above them scrolls.
 * `small` is true where pinning every answer would push what is approved out of view: the card then pins only
 * Allow and Deny. `more` is true while the card needs its own "scroll" caption.
 */
export function useCardFit(ref: RefObject<HTMLElement | null>): { more: boolean; small: boolean; refit: () => boolean } {
    const [more, setMore] = useState(false);
    const [small, setSmall] = useState(false);
    const frame = useRef(0);
    const scrolled = useCallback(() => {
        const next = !!ref.current && edges(ref.current);
        setMore(next);
        return next;
    }, [ref]);
    const refit = useCallback(() => {
        if (ref.current) setSmall(arrange(ref.current));
        return scrolled();
    }, [ref, scrolled]);
    useLayoutEffect(() => { refit(); });
    useEffect(() => {
        const card = ref.current;
        if (!card) return;
        // Observed changes are taken up on the next frame: resizing inside an observer's callback loops it.
        const later = () => {
            cancelAnimationFrame(frame.current);
            frame.current = requestAnimationFrame(refit);
        };
        const sized = typeof ResizeObserver === 'undefined' ? null : new ResizeObserver(later);
        const watch = () => {
            for (const el of [card, ...card.querySelectorAll(':scope > *, .perm-card-text, pre')]) sized?.observe(el);
        };
        watch();
        const changed = new MutationObserver(() => { watch(); later(); });
        changed.observe(card, { childList: true, subtree: true, characterData: true });
        card.addEventListener('scroll', scrolled, { capture: true, passive: true });
        window.addEventListener('resize', refit);
        later();
        return () => {
            cancelAnimationFrame(frame.current);
            sized?.disconnect();
            changed.disconnect();
            card.removeEventListener('scroll', scrolled, { capture: true });
            window.removeEventListener('resize', refit);
        };
    }, [ref, refit, scrolled]);
    return { more, small, refit };
}
