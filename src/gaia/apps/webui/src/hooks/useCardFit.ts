// Copyright(C) 2026 Advanced Micro Devices, Inc. All rights reserved.
// SPDX-License-Identifier: MIT

import { useCallback, useEffect, useLayoutEffect, useRef, useState, type RefObject } from 'react';

/** What is being approved, the most telling first, and the part of each that must be read. */
const SUBJECTS: Array<[string, string]> = [
    ['[data-testid="perm-image-question"]', 'p:last-child'],
    ['.perm-card-run', ''],
    ['.perm-card-change', 'pre'],
    ['.perm-files', 'li'],
    ['[data-testid="perm-other-args"]', 'dd'],
    ['[data-testid="perm-recipients"]', 'dd'],
    ['[data-testid="perm-automation"]', 'dd'],
    ['[data-testid="perm-calendar"]', 'dd'],
    ['.perm-mail-header', 'dd'],
    ['.perm-card-exact', ''],
    ['.perm-card-command', ''],
];

interface Layout {
    /** Tighter spacing, and buttons on two rows rather than three. */
    compact: boolean;
    /** "Keep for every chat" scrolls with the body rather than staying above the buttons. */
    optionInBody: boolean;
    /** Where what is approved moves so its first line shows: under the heading, or above it. */
    order: '' | 'second' | 'first';
}

/** Tried in turn: the first that shows the first line of what is approved is the card's layout. */
const LAYOUTS: Layout[] = [
    { compact: false, optionInBody: false, order: '' },
    { compact: true, optionInBody: false, order: '' },
    { compact: true, optionInBody: false, order: 'second' },
    { compact: true, optionInBody: true, order: '' },
    { compact: true, optionInBody: true, order: 'second' },
    { compact: true, optionInBody: true, order: 'first' },
];

/** A scrolling edge's fade, which the line that must be read stays clear of; a compact card's is shorter. */
const FADE_PX = 24;
const COMPACT_FADE_PX = 12;
/** A heading taller than this many lines scrolls with the body instead of holding its top. */
const PINNED_TITLE_LINES = 3;

const px = (value: string) => parseFloat(value) || 0;

/** Marks the block of the body that holds what is approved, and returns the part of it to read. */
function markSubject(text: HTMLElement): Element | null {
    const found = SUBJECTS.find(([block]) => text.querySelector(block));
    const block = found && text.querySelector(found[0]);
    for (const el of text.querySelectorAll('[data-subject]')) el.removeAttribute('data-subject');
    if (!found || !block) return null;
    let outer: Element = block;
    while (outer.parentElement && outer.parentElement !== text) outer = outer.parentElement;
    outer.setAttribute('data-subject', '');
    // A command's count of lines below goes where the command goes.
    if (outer.matches('.perm-card-run')) outer.nextElementSibling?.setAttribute('data-subject', '');
    return (found[1] && block.querySelector(found[1])) || block;
}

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

function apply(card: HTMLElement, { compact, order }: Layout): void {
    card.toggleAttribute('data-compact', compact);
    if (order) card.setAttribute('data-order', order);
    else card.removeAttribute('data-order');
}

/** Whether the card's room shows the first line of what is approved, under its pinned rows. */
function shows(card: HTMLElement, body: HTMLElement, subject: Element, layout: Layout, room: number): boolean {
    const style = getComputedStyle(card);
    const gap = px(style.rowGap);
    const option = card.querySelector<HTMLElement>('.perm-card-option');
    // Its words' height: the box around them may still be growing in.
    const label = option?.querySelector<HTMLElement>('.perm-card-everywhere');
    const optionHeight = label ? label.offsetHeight + gap : 0;
    const heldHeight = option && body.contains(option) ? option.offsetHeight + gap : 0;
    // The countdown's own row leaves a card that overflows, for the body's top.
    const line = card.querySelector<HTMLElement>('.perm-card-line');
    const timerRow = line ? line.offsetHeight + gap : 0;
    let pinned = px(style.paddingTop) + px(style.paddingBottom) + px(style.borderTopWidth) + px(style.borderBottomWidth);
    for (const row of card.children) {
        if (!(row instanceof HTMLElement) || row === body || row.matches('.perm-card-slot, .perm-card-option')) continue;
        const { position, display } = getComputedStyle(row);
        if (position !== 'absolute' && display !== 'none') pinned += row.offsetHeight + gap;
    }
    if (!layout.optionInBody) pinned += optionHeight;
    const content = body.scrollHeight - heldHeight + (layout.optionInBody ? optionHeight : 0);
    const bottom = firstLineBottom(subject, body);
    if (content <= room - pinned) return true;
    const hint = card.querySelector<HTMLElement>('.perm-card-scroll-size')?.offsetHeight ?? 0;
    return bottom + (layout.compact ? COMPACT_FADE_PX : FADE_PX) <= room - pinned + timerRow - hint - gap;
}

/** A file list keeps about two names however little room there is. */
const FILES_FLOOR_PX = 96;

/** Shrinks a long file list, so that what an answer covers stays in view under it. */
function fitFiles(body: HTMLElement): void {
    const list = body.querySelector<HTMLElement>('.perm-files');
    if (!list) return;
    const scrolled = list.scrollTop;
    list.style.maxHeight = '';
    const cover = body.querySelector('.perm-files-covers');
    const under = cover ? cover.getBoundingClientRect().bottom - body.getBoundingClientRect().top + body.scrollTop : 0;
    const over = under + FADE_PX - body.clientHeight;
    if (body.clientHeight > 0 && over > FADE_PX && list.offsetHeight > FILES_FLOOR_PX) {
        list.style.maxHeight = `${Math.max(FILES_FLOOR_PX, list.offsetHeight - over)}px`;
    }
    list.scrollTop = scrolled;
}

/** Picks the card's layout for its room. Returns whether "Keep for every chat" goes into the body. */
function arrange(card: HTMLElement): boolean {
    const body = card.querySelector<HTMLElement>('.perm-card-head');
    const text = body?.querySelector<HTMLElement>('.perm-card-text');
    const title = text?.querySelector<HTMLElement>('.perm-card-title');
    if (!body || !text || !title) return false;
    const scrolled = body.scrollTop;
    const room = parseFloat(getComputedStyle(card).maxHeight);
    const subject = markSubject(text);
    let chosen = LAYOUTS[0];
    // The app's reduced-motion rule transitions everything briefly, which would measure the layout being left.
    card.setAttribute('data-measuring', '');
    if (room > 0 && subject) {
        for (const layout of LAYOUTS) {
            chosen = layout;
            apply(card, layout);
            if (shows(card, body, subject, layout, room)) break;
        }
    }
    apply(card, chosen);
    const line = px(getComputedStyle(title).lineHeight);
    const loose = chosen.compact || (line > 0 && title.offsetHeight > line * PINNED_TITLE_LINES + 2);
    body.toggleAttribute('data-loose', loose);
    // A pinned heading covers the body's top: the fade and a focused row start below it.
    body.style.setProperty('--perm-pinned', loose ? '0px' : `${title.offsetHeight}px`);
    body.style.scrollPaddingTop = loose ? '' : `${title.offsetHeight + FADE_PX}px`;
    fitFiles(body);
    body.scrollTop = scrolled;
    card.removeAttribute('data-measuring');
    return chosen.optionInBody;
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
 * Keeps an approval card readable in the room it has. Its buttons stay put and the body above them scrolls, laid
 * out so the first line of what is approved shows. `more` is true while the card needs its own "scroll" caption.
 */
export function useCardFit(ref: RefObject<HTMLElement | null>): { more: boolean; optionInBody: boolean; refit: () => boolean } {
    const [more, setMore] = useState(false);
    const [optionInBody, setOptionInBody] = useState(false);
    const frame = useRef(0);
    const scrolled = useCallback(() => {
        const next = !!ref.current && edges(ref.current);
        setMore(next);
        return next;
    }, [ref]);
    const refit = useCallback(() => {
        if (ref.current) setOptionInBody(arrange(ref.current));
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
    return { more, optionInBody, refit };
}
