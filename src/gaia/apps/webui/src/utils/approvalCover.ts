// Copyright(C) 2026 Advanced Micro Devices, Inc. All rights reserved.
// SPDX-License-Identifier: MIT

/** Whether a person can see an approval card right now, so an Allow aimed at it is one they read. */

import { MOBILE_MAX_PX } from './constants';

/** Surfaces that take the whole screen or block what is under them while open. */
const MODAL_COVERS = '[aria-modal="true"], dialog[open], .vs-sheet.is-open';

function hiddenByAncestor(el: Element): boolean {
    return !!el.closest('[aria-hidden="true"], [inert], [hidden]');
}

/**
 * What takes the screen from the card: something `open`, or something `leaving`, still drawn as it fades
 * out though clicks already pass through it.
 */
export function coverOf(card: Element): 'open' | 'leaving' | null {
    let leaving = false;
    for (const cover of document.querySelectorAll(MODAL_COVERS)) {
        if (cover === card || cover.contains(card)) continue;
        if (cover.closest('.presence.is-exiting')) leaving = true;
        else if (!hiddenByAncestor(cover)) return 'open';
    }
    if (window.matchMedia?.(`(max-width: ${MOBILE_MAX_PX}px)`)?.matches && document.querySelector('.sb.is-open')) return 'open';
    return leaving ? 'leaving' : null;
}

/** How far inside an edge a corner is sampled, so a border or rounding never decides it. */
const CORNER_INSET = 3;

type Box = { left: number; top: number; right: number; bottom: number };

function clip(box: Box, within: Box): Box | null {
    const out = {
        left: Math.max(box.left, within.left),
        top: Math.max(box.top, within.top),
        right: Math.min(box.right, within.right),
        bottom: Math.min(box.bottom, within.bottom),
    };
    return out.right - out.left > 0 && out.bottom - out.top > 0 ? out : null;
}

/** A box's middle and its four corners, just inside its edges. */
function boxPoints(box: Box): Array<[number, number]> {
    const inset = Math.min(CORNER_INSET, (box.right - box.left) / 2, (box.bottom - box.top) / 2);
    const [l, r, t, b] = [box.left + inset, box.right - inset, box.top + inset, box.bottom - inset];
    return [[(box.left + box.right) / 2, (box.top + box.bottom) / 2], [l, t], [r, t], [l, b], [r, b]];
}

/** What a card must own on screen: what it asks, its buttons, a script card's warnings, the lasting choice above them, and each box showing what runs, where it shows inside the card. */
function askedBoxes(card: Element): Box[] {
    const head = card.querySelector('.perm-card-head');
    let headBox: Box | undefined = head?.getBoundingClientRect();
    let actions: Box | undefined = (card.querySelector('.perm-card-actions') ?? card).getBoundingClientRect();
    let option: Box | undefined = card.querySelector('.perm-card-option')?.getBoundingClientRect();
    const pinned = [...card.children].find((el) => el.classList.contains('perm-card-notice'));
    let notice: Box | undefined = pinned?.getBoundingClientRect();
    // A card that scrolls as a whole has parts out of its own view: only what shows is sampled.
    if (card.hasAttribute('data-scrolls')) {
        const own = card.getBoundingClientRect();
        headBox = headBox && (clip(headBox, own) ?? undefined);
        actions = clip(actions, own) ?? undefined;
        option = option && (clip(option, own) ?? undefined);
        notice = notice && (clip(notice, own) ?? undefined);
    }
    const boxes: Box[] = [headBox, notice, option, actions]
        .filter((box): box is Box => !!box && box.right - box.left > 0 && box.bottom - box.top > 0);
    for (const part of card.querySelectorAll('.perm-card-run, .perm-card-head .perm-card-pair')) {
        const shown = headBox ? clip(part.getBoundingClientRect(), headBox) : null;
        if (shown) boxes.push(shown);
    }
    return boxes;
}

/** What is drawn over the page while presses go through it, at least as it leaves, so that no hit test finds it. */
export const CLICK_THROUGH = '.toast, .undo-toast, .mem-toast, .info-bubble, .skill-tip, .resource-tip, .drag-overlay, .send-flight > *';
/** A message that goes by itself, with nothing on it that closes it. */
const PASSING = '.toast:not(.toast-dismissible), .undo-toast, .mem-toast, .send-flight > *';

/** Sent on `window` when a message moved, or began or stopped waiting for its turn, with no other change to the page. */
export const TOASTS_PLACED = 'gaia:toasts-placed';

/** Why a card can't be seen: something that can be closed lies over it, or the menu button, or a message that goes by itself, or the window is too small. */
export type CardHidden = 'covered' | 'menu' | 'passing' | 'small';

/** The button that opens the menu can't be closed: only more room moves the card out from under it. */
const FIXED = '.sidebar-toggle';

/** What presses go through that is drawn over what the card asks or its answers. */
function drawnOver(card: Element): 'covered' | 'passing' | null {
    const messages = [...document.querySelectorAll(CLICK_THROUGH)].filter((el) => {
        const { opacity, visibility } = getComputedStyle(el);
        return parseFloat(opacity) !== 0 && visibility !== 'hidden';
    });
    if (!messages.length) return null;
    const asked = askedBoxes(card);
    const over = messages.filter((el) => {
        const box = el.getBoundingClientRect();
        return asked.some((part) => {
            const shared = clip(part, box);
            return !!shared && shared.right - shared.left > 1 && shared.bottom - shared.top > 1;
        });
    });
    if (!over.length) return null;
    return over.every((el) => el.matches(PASSING)) ? 'passing' : 'covered';
}

/** The row that stays at the foot of a card scrolling as a whole: the way down, and Deny. */
export const footOf = (card: Element): HTMLElement | null => (card.hasAttribute('data-scrolls') ? card.querySelector<HTMLElement>(':scope > .perm-card-foot') : null);

/** A scrolling edge's fade, which an answer taller than what shows of the card may lose to it. */
const EDGE_FADE_PX = 24;

/** What an answer that scrolls with its card scrolls in, and from where to where that shows; null for a pinned one. */
function answerRoom(card: Element, button: Element): { view: Element; top: number; bottom: number } | null {
    const scrolls = card.hasAttribute('data-scrolls');
    const view = scrolls ? card : button.closest('.perm-card-head');
    if (!view) return null;
    let { top, bottom } = view.getBoundingClientRect();
    const title = view.querySelector('.perm-card-title');
    if (!scrolls && title && !view.hasAttribute('data-loose')) top += title.getBoundingClientRect().height;
    // A card scrolling as a whole keeps its hint and Deny stuck over what comes before them.
    const foot = footOf(card);
    if (foot) bottom = Math.min(bottom, foot.getBoundingClientRect().top || bottom);
    return { view, top, bottom };
}

/** The lines of a button's label, from the top. Pieces side by side are one line, such as Arabic and its English. */
function labelLines(button: Element): Shown[] {
    const texts = document.createTreeWalker(button, NodeFilter.SHOW_TEXT);
    const range = document.createRange();
    const parts: DOMRect[] = [];
    for (let node = texts.nextNode(); node; node = texts.nextNode()) {
        // The unseen copy only holds the room of the other wording.
        if (node.parentElement!.closest('.perm-steady-room')) continue;
        range.selectNodeContents(node);
        parts.push(...[...range.getClientRects?.() ?? []].filter(({ width, height }) => width > 0 && height > 1));
    }
    const lines: Shown[] = [];
    for (const { top, bottom } of parts.sort((a, b) => a.top - b.top)) {
        const line = lines[lines.length - 1];
        if (line && top < (line.top + line.bottom) / 2) line.bottom = Math.max(line.bottom, bottom);
        else lines.push({ top, bottom });
    }
    return lines;
}

/** What must be read of a button's label in `room`: all its lines, or the first where they are taller than that. Null where none is drawn. */
function labelToRead(button: Element, room: number): Shown | null {
    const lines = labelLines(button);
    if (!lines.length) return null;
    const all = { top: lines[0].top, bottom: Math.max(...lines.map((line) => line.bottom)) };
    return all.bottom - all.top <= room + 1 ? all : lines[0];
}

/**
 * Whether an answer that scrolls with its card shows enough to be pressed: whole, or as much of it as ever can with
 * its label there to read. A pinned answer is always in view.
 */
export function answerInView(card: Element, button: Element): boolean {
    const within = answerRoom(card, button);
    if (!within) return true;
    const { view, top, bottom } = within;
    const own = button.getBoundingClientRect();
    const shown = Math.min(own.bottom, bottom) - Math.max(own.top, top);
    const tall = own.height > bottom - top;
    if (!tall && own.top >= top - 1 && own.bottom <= bottom + 1) return true;
    // At the very end there is nowhere further to scroll.
    if (tall ? shown < bottom - top - EDGE_FADE_PX - 1 : !(view === card && atItsEnd(view) && shown > 0)) return false;
    const from = top + view.clientTop;
    const label = labelToRead(button, bottom - from);
    return !!label && label.top >= from - 1 && label.bottom <= bottom + 1;
}

/** Brings an answer that scrolls with its card into view, or its label where the card has no room for all of it. */
export function showAnswer(card: Element, button: Element): void {
    button.scrollIntoView?.({ block: 'nearest' });
    const within = answerRoom(card, button);
    if (!within || answerInView(card, button)) return;
    const { view, bottom } = within;
    const from = within.top + view.clientTop;
    const label = labelToRead(button, bottom - from);
    if (label) view.scrollTop += wayTo(label, from, bottom);
}

/** Whether the room an Allow scrolls in is too low for a line of its label, wherever it is scrolled to. */
function labelNeverFits(card: Element): boolean {
    const allow = card.querySelector('.perm-btn.is-primary');
    const within = allow && answerRoom(card, allow);
    if (!within) return false;
    const room = within.bottom - within.top - within.view.clientTop;
    const label = labelToRead(allow, room);
    return !!label && label.bottom - label.top > room + 1;
}

/** How far to scroll to bring a line to `top`, and the last fraction too for one as tall as the room, or the foot still cuts it. */
function wayTo(line: { top: number; bottom: number }, top: number, edge: number): number {
    const by = Math.floor(line.top - top);
    return line.bottom - by > edge + 1 ? by + 1 : by;
}

/** From where to where something shows. */
type Shown = { top: number; bottom: number };

const atItsEnd = (view: Element) => view.scrollHeight - view.clientHeight - view.scrollTop <= 1;

/** The room in the part of a card that scrolls: below a heading that stays put, above the row stuck at its foot. */
function roomOf(card: Element, view: Element): Shown {
    const box = view.getBoundingClientRect();
    const title = view.querySelector('.perm-card-title');
    const top = box.top + view.clientTop + (title &&!view.querySelector('[data-loose]') && !view.hasAttribute('data-loose') ? title.getBoundingClientRect().height : 0);
    const foot = view === card ? footOf(card)?.getBoundingClientRect().top : 0;
    return { top, bottom: Math.min(box.bottom, foot || box.bottom) };
}

/** What shows in that room: a line cut by the row at the foot is covered whole. */
function shownOf(card: Element, view: Element): Shown {
    const room = roomOf(card, view);
    return view === card && footOf(card) ? { ...room, bottom: cutLineTop(card, room.bottom) } : room;
}

/** How far down something taller than what shows was seen without a gap, for as long as it keeps its height. `on` keeps the record. */
function seenDownTo(on: Element, record: string, own: DOMRect, { top, bottom }: Shown): number {
    const [height, before] = (on.getAttribute(record) ?? '').split(' ').map(Number);
    let seen = height === Math.round(own.height) ? before : 0;
    if (top - own.top <= seen + 1) seen = Math.max(seen, bottom - own.top);
    on.setAttribute(record, `${Math.round(own.height)} ${Math.max(0, Math.floor(seen))}`);
    return seen;
}

/** Moves a card's warnings into view where they scroll with it, part by part when they are taller than it. True once all of them were seen. */
export function noticeRead(card: HTMLElement, reveal = false): boolean {
    const notice = card.querySelector('.perm-card-notice');
    const view = card.hasAttribute('data-scrolls') ? card : notice?.closest('.perm-card-head');
    if (!notice || !view || card.hasAttribute('data-notice-read')) return true;
    const { top, bottom } = shownOf(card, view);
    const own = notice.getBoundingClientRect();
    const tall = own.height > roomOf(card, view).bottom - top;
    const seen = tall ? seenDownTo(card, 'data-notice-seen', own, { top, bottom }) : 0;
    const read = tall ? seen >= own.height - 1 : own.top >= top - 1 && own.bottom <= bottom + 1;
    if (read) {
        card.setAttribute('data-notice-read', '');
        return true;
    }
    if (reveal) {
        const line = parseFloat(getComputedStyle(notice.firstElementChild ?? notice).lineHeight) || 1;
        // The next part starts on a whole line, so none is read in halves. Above a foot, what was seen already ends with one.
        const from = !tall ? 0 : footOf(card) ? Math.max(0, seen) : Math.floor(Math.max(0, seen) / line) * line;
        view.scrollTop += own.top + from - top;
    }
    return false;
}

/** The most of each edge that a fade may take. A card that scrolls as a whole has none. */
const fadeOf = (view: Element, { top, bottom }: Shown) => (view.hasAttribute('data-scrolls') ? 0 : Math.min(EDGE_FADE_PX, Math.max(0, bottom - top) / 4));

/** What shows of something that scrolls, clear of the fade over each edge with more past it. */
function unfaded(view: Element, shown: Shown): Shown {
    const fade = fadeOf(view, shown);
    return { top: view.scrollTop > 1 ? shown.top + fade : shown.top, bottom: atItsEnd(view) ? shown.bottom : shown.bottom - fade };
}

/** Where the last line with text in it is drawn: a line of a box that marks each of its own, else the last row of the text. */
function lastLine(run: Element): DOMRect | undefined {
    const line = [...run.querySelectorAll('.perm-run-line')].reverse().find((el) => el.textContent?.trim());
    return line ? line.getBoundingClientRect() : [...run.getClientRects()].pop();
}

/**
 * The short commands and scripts on the card whose last line hasn't been in view yet, whole and clear of every fade.
 * Nothing counts while the card is hidden or still coming in. One with its unseen part above what shows is marked `data-end-up`. `reveal` scrolls to the first of them, a part at a time where the line is taller than what shows.
 */
export function unseenRunEnds(card: HTMLElement, reveal = false): HTMLElement[] {
    const runs = [...card.querySelectorAll<HTMLElement>('[data-run-ends]:not([data-end-seen])')];
    if (!runs.length || enteringAnimations(card).length || approvalCardHidden(card)) return runs;
    const look = (run: HTMLElement) => {
        const view = card.hasAttribute('data-scrolls') ? card : run.closest('.perm-card-head');
        const own = lastLine(run);
        // Not drawn, so there is nothing to scroll to.
        if (!view || !own || own.height === 0) return null;
        const scrollers = (run.matches('.perm-card-run') ? [run, view] : [view]).map((el) => ({ el, part: () => (el === run ? run.getBoundingClientRect() : roomOf(card, view)) }));
        const parts = scrollers.map(({ el, part }) => unfaded(el, el === run ? part() : shownOf(card, view)));
        const shown = { top: Math.max(...parts.map(({ top }) => top)), bottom: Math.min(...parts.map(({ bottom }) => bottom)) };
        // Each edge may lose a quarter to its fade, so a line this tall can't always show whole.
        const tall = scrollers.some(({ el, part }) => own.height > (part().bottom - part().top) / (el.hasAttribute('data-scrolls') ? 1 : 2));
        const seen = Math.max(0, tall && shown.bottom > shown.top ? seenDownTo(run, 'data-end-part', own, shown) : 0);
        const whole = own.top >= shown.top - 1 && own.bottom <= shown.bottom + 1;
        // Past the top of the box itself, or of the card: a box scrolled out of view is where its own bottom is, wherever the line is in it.
        const from = own.top + seen;
        const up = scrollers.some(({ el, part }) => (el === run ? from : Math.min(from, run.getBoundingClientRect().bottom)) < unfaded(el, part()).top - 1);
        return { scrollers, seen, tall, up, read: whole || seen >= own.height - 1 };
    };
    const unseen = runs.filter((run) => {
        const at = look(run);
        if (at?.read) run.setAttribute('data-end-seen', '');
        run.toggleAttribute('data-end-up', !!at?.up && !at.read);
        return at && !at.read;
    });
    if (reveal && unseen.length) {
        const run = unseen[0];
        const { scrollers, seen, tall } = look(run)!;
        for (const { el, part } of scrollers) {
            const own = lastLine(run)!;
            const { top, bottom } = unfaded(el, part());
            // Clear of the fade that scrolling brings to the top.
            if (tall) el.scrollTop += Math.floor(own.top + seen - part().top - fadeOf(el, part()));
            else if (own.bottom > bottom) el.scrollTop += Math.ceil(own.bottom - bottom);
            else if (own.top < top) el.scrollTop -= Math.ceil(top - own.top);
        }
    }
    return unseen;
}

/** Room over a cut line in which it fades out. */
const CUT_FADE_PX = 3;

/**
 * The lines of text and the buttons between two heights of a card that scrolls as a whole, as far as they fit `room`: of one taller than it,
 * a part is all there ever is to see. What matches `skip` is left out.
 */
function linesOf(card: Element, from: number, to: number, room: number, skip: string): Array<{ line: Shown; heading: boolean }> {
    const title = card.querySelector('.perm-card-title');
    const fits = (line: Shown) => line.bottom - line.top <= room + 1;
    const texts = document.createTreeWalker(card, NodeFilter.SHOW_ELEMENT | NodeFilter.SHOW_TEXT, (node) => {
        if (!(node instanceof Element)) return NodeFilter.FILTER_ACCEPT;
        const box = node.getBoundingClientRect();
        return node.matches(`.perm-card-foot, ${skip}`) || (box.height > 0 && (box.bottom < from || box.top > to)) ? NodeFilter.FILTER_REJECT : NodeFilter.FILTER_SKIP;
    });
    const range = document.createRange();
    const found = [];
    for (let node = texts.nextNode(); node; node = texts.nextNode()) {
        // A button that doesn't fit goes by its text.
        const pressed = node.parentElement!.closest('button');
        const button = pressed?.getBoundingClientRect();
        // A box that scrolls by itself shows only what is in it.
        const box = node.parentElement!.closest('pre, .perm-files, .perm-card-diff')?.getBoundingClientRect();
        const inBox = (line: Shown) => !box || (line.bottom > box.top + 1 && line.top < box.bottom - 1);
        range.selectNodeContents(node);
        const drawn = () => [...range.getClientRects?.() ?? []].filter((line) => line.width > 0);
        for (const line of !pressed || !button ? drawn() : !fits(button) ? labelLines(pressed) : button.width > 0 ? [button] : []) {
            if (fits(line) && inBox(line)) found.push({ line, heading: !!title?.contains(node) });
        }
    }
    return found;
}

/** Where the line that `edge`, the top of a card's foot, cuts starts, else `edge`. */
function cutLineTop(card: Element, edge: number): number {
    const top = card.getBoundingClientRect().top + card.clientTop;
    // Under a refusal there is nothing to read on for, however little room it leaves.
    const room = card.querySelector('.perm-card-down.is-refused') ? Infinity : edge - top;
    return Math.min(edge, ...linesOf(card, top, edge, room, '.is-counted').filter(({ line, heading }) => !heading && line.top < edge - 1 && line.bottom > edge + 1).map(({ line }) => line.top));
}

/** How far to scroll a card that scrolls as a whole and stopped with no line showing whole: on to the next one, or back to the one before where it was going `up`. */
export function toWholeLine(card: Element, up: boolean): number {
    const edge = footOf(card)?.getBoundingClientRect().top;
    if (!edge) return 0;
    const top = card.getBoundingClientRect().top + card.clientTop;
    // Not the count under a box, which fades where it isn't needed.
    const lines = (from: number, to: number) => linesOf(card, from, to, edge - top, '.perm-card-below');
    if (lines(top, edge).some(({ line }) => line.top >= top - 1 && line.bottom <= edge + 1)) return 0;
    const ways = lines(-Infinity, Infinity).map(({ line }) => wayTo(line, top, edge));
    const next = Math.min(...ways.filter((by) => by > 0));
    const before = Math.max(...ways.filter((by) => by < 0));
    return [...(up ? [before, next] : [next, before]), 0].find(Number.isFinite)!;
}

/** How far the foot of a card that scrolls as a whole covers what is above it, so no line shows in part. The heading stays clear. */
export function cutLineCover(card: Element): number {
    const foot = footOf(card);
    if (!foot) return 0;
    const edge = foot.getBoundingClientRect().top;
    const from = cutLineTop(card, edge);
    if (from === edge) return 0;
    const heading = card.querySelector('.perm-card-title')?.getBoundingClientRect().bottom ?? 0;
    return Math.max(0, Math.ceil(edge - Math.max(from - CUT_FADE_PX, heading)));
}

/** True when so little of the body shows that not even its heading and a line under it do. */
function squeezed(card: Element): boolean {
    const body = card.querySelector('.perm-card-head');
    const title = body?.querySelector('.perm-card-title');
    if (!body || !title) return false;
    const box = body.getBoundingClientRect();
    const own = card.getBoundingClientRect();
    // A card scrolling as a whole takes its heading along, so what counts is the room the card itself has.
    const shown = card.hasAttribute('data-scrolls') ? own.height : Math.min(box.bottom, own.bottom) - Math.max(box.top, own.top);
    const line = parseFloat(getComputedStyle(title).lineHeight) || 0;
    return shown + 1 < Math.min(title.getBoundingClientRect().height + line, body.scrollHeight);
}

/**
 * Why the card can't be seen: something (a dialog, Settings, a drawer, a sheet) hides it or sits over it, a
 * message passes over it, or the window has no room for it. What can be closed comes first. Null while it can.
 */
export function approvalCardHidden(card: Element): CardHidden | null {
    if (!card.isConnected || hiddenByAncestor(card) || coverOf(card)) return 'covered';
    const drawn = drawnOver(card);
    if (drawn === 'covered') return drawn;
    if (squeezed(card) || labelNeverFits(card)) return drawn ?? 'small';
    if (typeof document.elementFromPoint !== 'function') return drawn;
    const own = card.getBoundingClientRect();
    let passing = drawn === 'passing';
    let small = false;
    let menu = false;
    for (const [x, y] of askedBoxes(card).flatMap(boxPoints)) {
        const top = document.elementFromPoint(x, y);
        const offScreen = x < 0 || y < 0 || x >= window.innerWidth || y >= window.innerHeight;
        if (!offScreen && (!top || card.contains(top))) continue;
        // Out of the window, or cut off by the card's own edge: no room for it, rather than something over it.
        if (offScreen || x < own.left || x > own.right || y < own.top || y > own.bottom) small = true;
        else if (top!.closest(PASSING)) passing = true;
        else if (top!.closest(FIXED)) menu = true;
        else return 'covered';
    }
    return menu ? 'menu' : passing ? 'passing' : small ? 'small' : null;
}

/** True when the card is hidden, squeezed, off screen, or something sits over it. */
export const approvalCardCovered = (card: Element): boolean => approvalCardHidden(card) !== null;

/** The animations still running that grow or move the card in. */
export function enteringAnimations(card: Element | null): Animation[] {
    if (!card || typeof document.getAnimations !== 'function') return [];
    return document.getAnimations().filter((a) => {
        const target = (a.effect as KeyframeEffect | null)?.target;
        // One that never ends (a pulse on a surface around the card) is no entrance.
        return a.playState === 'running' && !!target && target.contains(card) && a.effect?.getComputedTiming?.().endTime !== Infinity;
    });
}

/**
 * Calls `uncovered` whenever something over the card starts to go away or has gone, and on a press that lands on
 * something over it. Returns what stops the watch.
 */
export function watchCovers(card: Element, uncovered: () => void): () => void {
    let was: 'open' | 'leaving' | 'covered' | 'menu' | 'passing' | null = null;
    let frame = 0;
    let stopped = false;
    let waiting = false;
    const look = (): typeof was => {
        const cover = coverOf(card);
        if (cover) return cover;
        const drawn = drawnOver(card);
        // A card still growing in is cut off by its own entrance: what lies over it is looked for once that ends.
        const entering = enteringAnimations(card);
        if (!entering.length) {
            const hidden = approvalCardHidden(card);
            return hidden === 'small' ? null : hidden;
        }
        if (!waiting) {
            waiting = true;
            void Promise.allSettled(entering.map((a) => a.finished)).then(() => {
                waiting = false;
                if (!stopped) check();
            });
        }
        return drawn ?? (was === 'covered' || was === 'menu' || was === 'passing' ? was : null);
    };
    const check = () => {
        const now = look();
        const gone = was !== null && now !== was && now !== 'open';
        was = now;
        if (gone) uncovered();
        // A sent message flies over the page with no other change to see.
        if (document.querySelector('.send-flight')) soon();
    };
    const soon = () => {
        cancelAnimationFrame(frame);
        frame = requestAnimationFrame(check);
    };
    was = look();
    const changed = new MutationObserver(() => {
        check();
        // Once more when the change has been laid out.
        soon();
    });
    changed.observe(document.body, { childList: true, subtree: true, attributes: true, attributeFilter: ['class', 'open', 'hidden', 'inert', 'aria-hidden', 'aria-modal'] });
    // A toast fades or moves away with no change to the page.
    const ENDS = ['animationend', 'animationcancel', 'transitionend', 'transitioncancel'];
    for (const end of ENDS) document.addEventListener(end, check, true);
    window.addEventListener('resize', soon);
    window.addEventListener(TOASTS_PLACED, check);
    // A tip shown by the style sheet alone comes and goes as the pointer or the focus enters and leaves what it belongs to.
    const TIPS = ['pointerout', 'focusin', 'focusout'];
    for (const tip of TIPS) document.addEventListener(tip, soon, true);
    const pressed = (e: MouseEvent) => {
        check();
        if (!(e.target instanceof Node) || card.contains(e.target)) return;
        const { left, right, top, bottom } = card.getBoundingClientRect();
        if (e.clientX > left && e.clientX < right && e.clientY > top && e.clientY < bottom) uncovered();
    };
    document.addEventListener('pointerdown', pressed, true);
    document.addEventListener('click', pressed, true);
    return () => {
        stopped = true;
        changed.disconnect();
        cancelAnimationFrame(frame);
        for (const end of ENDS) document.removeEventListener(end, check, true);
        window.removeEventListener('resize', soon);
        window.removeEventListener(TOASTS_PLACED, check);
        for (const tip of TIPS) document.removeEventListener(tip, soon, true);
        document.removeEventListener('pointerdown', pressed, true);
        document.removeEventListener('click', pressed, true);
    };
}

/** The approval card for `promptId` that is on screen and uncovered, else null. */
export function uncoveredApprovalCard(promptId: string): HTMLElement | null {
    const cards = [...document.querySelectorAll<HTMLElement>('section.perm-card')]
        .filter((card) => card.getAttribute('aria-labelledby') === `perm-${promptId}`);
    return cards.find((card) => !approvalCardCovered(card)) ?? null;
}

/** Scroll the chat's approval card for `promptId` into view once it renders, and focus it. */
export function revealApprovalCard(promptId: string, tries = 60): void {
    const card = [...document.querySelectorAll<HTMLElement>('section.perm-card')]
        .find((el) => el.getAttribute('aria-labelledby') === `perm-${promptId}`);
    if (card) {
        card.scrollIntoView?.({ block: 'nearest' });
        card.focus({ preventScroll: true });
        return;
    }
    if (tries > 0) requestAnimationFrame(() => revealApprovalCard(promptId, tries - 1));
}

/** Whether a spoken yes may answer `promptId`: its card is uncovered, armed and offers an Allow that would count now. */
export function spokenAllowCounts(promptId: string): boolean {
    const card = uncoveredApprovalCard(promptId);
    if (!card?.hasAttribute('data-armed')) return false;
    const allow = card.querySelector<HTMLButtonElement>('.perm-btn.is-primary');
    return !!allow && !allow.disabled && allow.getAttribute('aria-disabled') !== 'true' && noticeRead(card) && !unseenRunEnds(card).length && answerInView(card, allow);
}
