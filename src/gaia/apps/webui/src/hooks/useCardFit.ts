// Copyright(C) 2026 Advanced Micro Devices, Inc. All rights reserved.
// SPDX-License-Identifier: MIT

import { useCallback, useEffect, useLayoutEffect, useRef, useState, type RefObject } from 'react';
import { answerInView, cutLineCover, enteringAnimations, footOf, toWholeLine } from '../utils/approvalCover';
import { cardLeft, type CardLeft } from '../utils/cardLeft';

/** What is being approved, the most telling first: the block that holds it, and the part of it read first. */
const SUBJECTS: Array<[string, string]> = [
    ['[data-testid="perm-image-question"]', ':scope [data-testid="perm-image-asked"]'],
    // A box of arguments is read from its top, whatever runs further down in it.
    [':scope > .perm-card-run', ':scope > .perm-card-run'],
    // A saved file's path says where it goes, so it is read before the text.
    ['.perm-card-change', ':scope > .perm-card-detail'],
    ['.perm-files', ':scope .perm-files li'],
    ['.perm-card-box :is(dd, .perm-card-run)', ':scope .perm-card-box :is(dd, .perm-card-run)'],
    ['.perm-card-facts', ':scope .perm-card-facts dd'],
    ['.perm-card-exact', ':scope .perm-card-exact'],
    ['.perm-card-command', ':scope .perm-card-command'],
];

/** What a small card warns of or quotes, above what is approved. */
const NOTES = '.perm-card-cut, .perm-card-auto, .perm-card-risk, .perm-card-question, [data-testid="perm-real-path"]';
/** The first of these in the body, but for the warnings a script's card holds just above its answers. */
const leading = (within: Element, selector: string) => [...within.querySelectorAll(selector)].find((el) => !el.closest('.perm-card-notice')) ?? null;
/** What leads a small card, above what it lists. */
const LEADS = ['[data-testid="perm-row-tool"]', NOTES, '[data-testid="perm-recipients"] dd', '.perm-card-place'];

/** A larger window than this keeps every answer pinned while the card fits, on however many rows. A smaller one does while they share a row. */
const NARROW_OR_SHORT = '(max-width: 600px), (max-height: 700px)';
/** A window so small that only Allow and Deny are pinned, whatever the card holds. */
const SMALL_WINDOW = '(max-width: 360px) and (max-height: 600px)';
/** A scrolling edge's fade, which the line that must be read stays clear of. */
const FADE_PX = 24;
/** The short card's padding above and below, and the gap between its rows. */
const SHORT_PAD_PX = 3;
const SHORT_GAP_PX = 2;
/** The short card's fade at a scrolling edge. */
const SHORT_FADE_PX = 6;
/** The empty part of a drawn line, under its letters. */
const LEADING_PX = 3;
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

/** What the card draws around its body: its frame, and the rows under it that are always there. */
function chrome(card: HTMLElement, body: HTMLElement): number {
    const style = getComputedStyle(card);
    const gap = px(style.rowGap);
    let taken = px(style.paddingTop) + px(style.paddingBottom) + px(style.borderTopWidth) + px(style.borderBottomWidth);
    for (const row of card.children) {
        // The body itself, its caption, and the countdown's row, which a crowded card moves to the body's top.
        if (!(row instanceof HTMLElement) || row === body || row.matches('.perm-card-slot, .perm-card-option, .perm-card-line')) continue;
        const { position, display } = getComputedStyle(row);
        if (position !== 'absolute' && position !== 'sticky' && display !== 'none') taken += row.offsetHeight + gap;
    }
    return taken;
}

/** The part of what is approved that is read first. */
function subjectOf(body: HTMLElement): Element | null {
    const text = body.querySelector('.perm-card-text');
    const found = SUBJECTS.find(([block]) => text?.querySelector(block));
    return (found && text?.querySelector(found[1])) ?? null;
}

/** The bottom of the first line of what is approved, or of what leads it, from the top of the body's content. Of a card that names neither, its heading. */
function firstRead(body: HTMLElement): number {
    const text = body.querySelector('.perm-card-text');
    const subject = subjectOf(body);
    if (!subject) return body.querySelector<HTMLElement>('.perm-card-title')?.offsetHeight ?? 0;
    const first = [subject, ...LEADS.map((selector) => leading(text!, selector))];
    return Math.max(...first.map((el) => (el ? firstLineBottom(el, body) : 0)));
}

/** The room the card needs, with every answer pinned, to show the first line of what is approved. */
function neededRoom(card: HTMLElement, body: HTMLElement): number {
    const read = firstRead(body);
    if (!read) return 0;
    const style = getComputedStyle(card);
    const gap = px(style.rowGap);
    let pinned = chrome(card, body);
    // The lasting pair by its own height: the box around it may still be growing in.
    const pair = card.querySelector<HTMLElement>(':scope > .perm-card-option .perm-card-pair');
    if (pair) pinned += pair.offsetHeight + gap;
    const line = card.querySelector<HTMLElement>(':scope > .perm-card-line');
    const whole = body.scrollHeight + (line ? line.offsetHeight + gap : 0);
    const caption = card.querySelector<HTMLElement>('.perm-card-scroll-size')?.offsetHeight ?? 0;
    return pinned + Math.min(whole, read + FADE_PX + caption + gap);
}

/** Whether the pinned answers, or the lasting choice above them, are drawn on more than one row. */
function answersWrap(card: HTMLElement): boolean {
    const always = card.querySelector(':scope > .perm-card-option .perm-card-pair .perm-btn');
    if (always && labelLines(always) > 1) return true;
    return ['.perm-card-actions .perm-btn', ':scope > .perm-card-option .perm-card-pair > *'].some((row) => {
        const parts = [...card.querySelectorAll<HTMLElement>(row)];
        return parts.length > 1 && parts[parts.length - 1].offsetTop >= parts[0].offsetTop + parts[0].offsetHeight;
    });
}

/** Shrinks a long file list, so that what an answer covers stays in view under it. */
function fitFiles(card: HTMLElement, body: HTMLElement, small: boolean): void {
    const list = body.querySelector<HTMLElement>('.perm-files');
    if (!list) return;
    const scrolled = list.scrollTop;
    list.style.maxHeight = '';
    const cover = small ? null : body.querySelector('.perm-files-covers');
    const under = cover ? cover.getBoundingClientRect().bottom - body.getBoundingClientRect().top + body.scrollTop : 0;
    // Room for the caption is kept free whether it shows or not: a list that grew as it closed would bring it back.
    const gap = px(getComputedStyle(card).rowGap);
    const slot = card.querySelector<HTMLElement>('.perm-card-slot');
    const caption = card.querySelector<HTMLElement>('.perm-card-scroll-size');
    const room = body.clientHeight + (slot ? slot.offsetHeight + gap : 0);
    const over = under + FADE_PX - (room - (caption ? caption.offsetHeight + gap : 0));
    if (cover && body.clientHeight > 0 && over > 0 && body.scrollHeight > room + 1 && list.offsetHeight > FILES_FLOOR_PX) {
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
    const drawn = `${card.hasAttribute('data-compact')} ${row.clientWidth} ${getComputedStyle(row.lastElementChild ?? row).fontSize} ${row.textContent}`;
    if (row.dataset.drawn === drawn) return;
    row.dataset.drawn = drawn;
    row.removeAttribute('data-stack');
    const buttons = [...row.querySelectorAll('button')];
    if (card.hasAttribute('data-compact') && buttons.length > 1) row.toggleAttribute('data-stack', buttons.some((button) => labelLines(button) > 2));
}

/**
 * How a card too small to pin both answers is drawn: only Deny stays, with Allow at the body's end. Under `short`
 * the heading stays too; under `scrolls` it goes along with the rest. Each layout is kept only where the body still
 * holds its heading and two lines, and shows the first line of what is approved whole where the next one would.
 */
function squeeze(card: HTMLElement, body: HTMLElement, title: HTMLElement): { short: boolean; scrolls: boolean } {
    const none = { short: false, scrolls: false };
    const allow = card.querySelector<HTMLElement>('.perm-btn.is-primary');
    const deny = card.querySelector<HTMLElement>('.perm-card-actions .perm-btn:last-child');
    // The room isn't measured yet where the card sits outside the composer.
    if (!allow || !deny || !card.style.getPropertyValue('--perm-room')) return none;
    // A card that something moves draws its buttons out of shape: it keeps its layout, and is measured once that ends.
    if (enteringAnimations(card).length) return { short: card.hasAttribute('data-short'), scrolls: card.hasAttribute('data-scrolls') };
    const style = getComputedStyle(card);
    const room = px(style.maxHeight);
    const line = px(getComputedStyle(title).lineHeight);
    const least = title.offsetHeight + Math.max(2 * line, allow.offsetHeight);
    // What both answers pinned would need can only be measured while they are, so it is remembered, for as
    // long as the width and the caption's height (the fonts) stay as they were.
    const caption = card.querySelector<HTMLElement>('.perm-card-scroll-size')?.offsetHeight ?? 0;
    const at = `${card.offsetWidth} ${caption}`;
    const squeezed = card.hasAttribute('data-short') || card.hasAttribute('data-scrolls');
    let read = firstRead(body);
    if (card.hasAttribute('data-compact') && !squeezed) {
        // A box read to its end closes the count under it, which must not change the layout under the reader.
        const readAt = `${at} ${room}`;
        if (card.dataset.readAt === readAt) read = Math.max(read, Number(card.dataset.read));
        card.dataset.read = String(read);
        card.dataset.readAt = readAt;
    }
    // The short card's own frame, as PermissionPrompt.css draws it.
    const frame = 2 * SHORT_PAD_PX + px(style.borderTopWidth) + px(style.borderBottomWidth) + SHORT_GAP_PX;
    // A tighter layout is worth it for that line only where it shows it.
    const readable = read - LEADING_PX <= room - (frame - SHORT_GAP_PX) - caption;
    if (card.hasAttribute('data-compact') && !squeezed) {
        // A body that fits whole needs no caption; a clipped one shows it under what must be read.
        const needs = (read: number) => chrome(card, body) + Math.min(body.scrollHeight, read + caption + px(style.rowGap));
        card.dataset.both = String(needs(Math.max(title.offsetHeight + 2 * line, readable && !leading(body, NOTES) ? read + LEADING_PX : 0)));
        // A connector's From row, above what is approved, can be what pushes it under the pinned answers.
        const from = body.querySelector<HTMLElement>('[data-testid="perm-from-rows"]');
        const approved = from ? needs(read) : 0;
        card.dataset.pushed = `${approved} ${approved - (from?.offsetHeight ?? 0)}`;
        card.dataset.bothAt = at;
    }
    const [approved, withoutFrom] = (card.dataset.pushed ?? '0 0').split(' ').map(Number);
    const pushedOut = room < approved && room >= withoutFrom;
    if (card.dataset.bothAt !== at || (room >= Number(card.dataset.both) && !pushedOut)) return none;
    const left = room - frame - deny.offsetHeight;
    const cutOff = readable && read + SHORT_FADE_PX > left;
    return left >= least && !cutOff ? { short: true, scrolls: false } : { short: false, scrolls: true };
}

/** How the card is drawn: `small` pins only what answers it, `short` its heading and Deny, `scrolls` only Deny. */
interface Layout { small: boolean; short: boolean; scrolls: boolean }

const FULL: Layout = { small: false, short: false, scrolls: false };

/** Picks the card's layout, and fits what scrolls to how it is drawn now. */
function arrange(card: HTMLElement): Layout {
    const body = card.querySelector<HTMLElement>('.perm-card-head');
    const title = body?.querySelector<HTMLElement>('.perm-card-title');
    if (!body || !title) return FULL;
    // A transition still running would be measured part way.
    for (const running of card.getAnimations?.({ subtree: true }) ?? []) {
        if (running instanceof CSSTransition) running.finish();
    }
    const small = card.hasAttribute('data-compact');
    fitAnswers(card);
    // What the full layout needs can only be measured while it is drawn, so it is remembered for the width.
    if (!small) {
        card.dataset.needs = String(neededRoom(card, body));
        card.toggleAttribute('data-wraps', answersWrap(card));
        card.toggleAttribute('data-lasting', !!card.querySelector(':scope > .perm-card-option .perm-card-pair'));
        card.dataset.needsAt = String(card.offsetWidth);
    }
    const line = px(getComputedStyle(title).lineHeight);
    const { short, scrolls } = squeeze(card, body, title);
    // With Allow at the body's end, the heading stays put all the way down to it.
    const squeezedNow = card.hasAttribute('data-short') || card.hasAttribute('data-scrolls');
    // A card scrolling as a whole pins no heading: it would cover the Allow at the end.
    const loose = card.hasAttribute('data-scrolls')
        || (!squeezedNow && (small || (line > 0 && title.offsetHeight > line * PINNED_TITLE_LINES + 2)));
    body.toggleAttribute('data-loose', loose);
    // A pinned heading covers the body's top: the fade and a focused row start below it.
    body.style.setProperty('--perm-pinned', loose ? '0px' : `${title.offsetHeight}px`);
    body.style.scrollPaddingTop = loose ? '' : `${title.offsetHeight + (squeezedNow ? 0 : FADE_PX)}px`;
    fitFiles(card, body, small);
    // Bringing an answer into view stops short of the row stuck at the foot of a scrolling card.
    const foot = footOf(card);
    card.style.scrollPaddingBottom = foot ? `${foot.offsetHeight + 1}px` : '';
    if (short || scrolls) return { small: true, short, scrolls };
    const compact = { small: true, short: false, scrolls: false };
    if (window.matchMedia?.(SMALL_WINDOW)?.matches) return compact;
    // At a new width the full layout is drawn again, to be measured.
    if (small && card.dataset.needsAt !== String(card.offsetWidth)) return FULL;
    const room = parseFloat(getComputedStyle(card).maxHeight);
    const over = room < Number(card.dataset.needs);
    if (window.matchMedia?.(NARROW_OR_SHORT)?.matches) return over || card.hasAttribute('data-wraps') ? compact : FULL;
    // A larger window gains room only by unpinning a lasting choice.
    return over && card.hasAttribute('data-lasting') ? compact : FULL;
}

/** Whether an element shows whole between a box's top and `bottom`. */
function shows(el: Element, box: DOMRect, bottom = box.bottom): boolean {
    const own = el.getBoundingClientRect();
    return own.top >= box.top - 1 && own.bottom <= bottom + 1;
}

/** The count of further lines drawn right under a command box; null while it has none. */
function countUnder(box: Element): HTMLElement | null {
    const next = box.nextElementSibling;
    const count = next?.matches('.is-exiting') ? null : next?.querySelector<HTMLElement>('.perm-card-below');
    return count && count.offsetHeight > 0 && getComputedStyle(count).visibility !== 'hidden' ? count : null;
}

interface Edges { more: boolean; begun: boolean; left: CardLeft | null; allowSeen: boolean }

const NOTHING_LEFT: Edges = { more: false, begun: false, left: null, allowSeen: true };

/**
 * Marks each scroll edge with more past it. `more` says the card's own caption is wanted, `begun` that
 * the first line of what is approved has shown whole, `left` how much of it is still to be read, and `allowSeen` that an Allow which scrolls
 * with the card is in view.
 */
function edges(card: HTMLElement): Edges {
    const body = card.querySelector<HTMLElement>('.perm-card-head');
    if (!body) return NOTHING_LEFT;
    const scrolls = card.hasAttribute('data-scrolls');
    const view = scrolls ? card : body;
    // The caption's own room counts as the body's, so showing or closing it can't change the answer.
    const caption = card.querySelector<HTMLElement>('.perm-card-slot');
    const spare = caption ? caption.offsetHeight + px(getComputedStyle(card).rowGap) : 0;
    const box = view.getBoundingClientRect();
    const over = view.scrollHeight - view.clientHeight - spare;
    const below = over - view.scrollTop > 1;
    const ended = over > 1 && !below;
    footOf(card)?.style.setProperty('--perm-cut', `${cutLineCover(card)}px`);
    // A box with more in it and nothing of its own that says so.
    let uncounted = false;
    // A count that is there, but scrolled out of view.
    let countAway = false;
    for (const el of card.querySelectorAll<HTMLElement>('.perm-card-head, .perm-files, pre, .perm-card-diff')) {
        const inside = el.scrollHeight - el.clientHeight - el.scrollTop > 1;
        el.toggleAttribute('data-more-above', el.clientHeight > 0 && el.scrollTop > 1);
        el.toggleAttribute('data-more-below', inside);
        if (!inside || el === body) continue;
        // A command box counts its own lines, under it; any other box with more has only this caption.
        const count = el.matches('.perm-card-run') ? countUnder(el) : null;
        if (!count) uncounted = true;
        else if (!shows(count, box, box.bottom + spare)) countAway = true;
    }
    // A count speaks for its own box only: whatever lies under the view needs the card's hint too.
    const more = uncounted || below || (!ended && countAway);
    card.toggleAttribute('data-page-hint', more);
    const allow = card.querySelector(`${scrolls ? '' : '.perm-card-head '}.perm-btn.is-primary`);
    return { more, ...(more && !scrolls ? counted(card, body, box.bottom + spare) : UNREAD), allowSeen: !allow || answerInView(card, allow) };
}

const UNREAD = { begun: false, left: null };

/** What the caption says, as the card stands with it open: a count only where no box in view gives its own. */
function counted(card: HTMLElement, body: HTMLElement, open: number): Pick<Edges, 'begun' | 'left'> {
    const title = body.querySelector<HTMLElement>('.perm-card-title');
    if (!title?.offsetHeight) return UNREAD;
    const caption = card.querySelector<HTMLElement>('.perm-card-scroll-size')?.offsetHeight ?? 0;
    const bottom = open - caption - px(getComputedStyle(card).rowGap);
    const subject = subjectOf(body);
    // Deep in the edge's fade a line isn't read yet, however whole it is.
    const view = body.getBoundingClientRect();
    const readable = bottom - view.top - FADE_PX / 2;
    if (subject && firstLineBottom(subject, body) - body.scrollTop > readable) return UNREAD;
    const spoken = [...body.querySelectorAll('.perm-card-run')].some((box) => {
        const count = countUnder(box);
        return !!count && shows(count, view, bottom);
    });
    const left = cardLeft(body, bottom);
    return { begun: true, left: spoken || !left?.n ? null : left };
}

/**
 * Keeps an approval card readable in the room it has. Its answers stay put and the body above them scrolls.
 * `small` is true where pinning every answer would push what is approved out of view: the card then pins only
 * Allow and Deny. `short` and `scrolls` pin only Deny, the second with no heading over what scrolls. `more` is true while the card needs its own
 * caption, `begun` once what is approved has come into view, `left` is what that caption counts (null while it
 * only says to scroll), and `allowSeen` is false
 * while an Allow that scrolls is out of view.
 */
export function useCardFit(ref: RefObject<HTMLElement | null>): Layout & Edges & { refit: () => boolean } {
    const [seen, setSeen] = useState(NOTHING_LEFT);
    const [layout, setLayout] = useState(FULL);
    const frame = useRef(0);
    const scrolled = useCallback(() => {
        const next = ref.current ? edges(ref.current) : NOTHING_LEFT;
        setSeen((was) => (was.more === next.more && was.begun === next.begun && was.allowSeen === next.allowSeen && was.left?.n === next.left?.n && was.left?.files === next.left?.files ? was : next));
        return next.more;
    }, [ref]);
    const refit = useCallback(() => {
        if (ref.current) {
            const next = arrange(ref.current);
            setLayout((was) => (was.small === next.small && was.short === next.short && was.scrolls === next.scrolls ? was : next));
        }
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
        let stopped = card.scrollTop;
        const settle = () => {
            const by = toWholeLine(card, card.scrollTop < stopped);
            if (by) card.scrollTop += by;
            stopped = card.scrollTop;
        };
        card.addEventListener('scrollend', settle);
        window.addEventListener('resize', refit);
        later();
        return () => {
            cancelAnimationFrame(frame.current);
            sized?.disconnect();
            changed.disconnect();
            card.removeEventListener('scroll', scrolled, { capture: true });
            card.removeEventListener('scrollend', settle);
            window.removeEventListener('resize', refit);
        };
    }, [ref, refit, scrolled]);
    return { ...layout, ...seen, refit };
}
