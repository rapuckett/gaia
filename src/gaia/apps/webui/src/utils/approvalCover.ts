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

/** A scrolling edge's fade, which an answer taller than what shows of the card may lose to it. */
const EDGE_FADE_PX = 24;

/**
 * Whether an answer that scrolls with its card shows enough to be pressed: whole, or as much of it as ever can.
 * A pinned answer is always in view.
 */
export function answerInView(card: Element, button: Element): boolean {
    const scrolls = card.hasAttribute('data-scrolls');
    const view = scrolls ? card : button.closest('.perm-card-head');
    if (!view) return true;
    const box = view.getBoundingClientRect();
    let { top, bottom } = box;
    const title = view.querySelector('.perm-card-title');
    if (!scrolls && title && !view.hasAttribute('data-loose')) top += title.getBoundingClientRect().height;
    const atEnd = view.scrollHeight - view.clientHeight - view.scrollTop <= 1;
    // A card scrolling as a whole keeps its hint stuck over what comes before it, until the end is reached.
    const hint = scrolls && !atEnd ? card.querySelector('.perm-card-down') : null;
    if (hint && button.compareDocumentPosition(hint) & Node.DOCUMENT_POSITION_FOLLOWING) bottom = Math.min(bottom, hint.getBoundingClientRect().top || bottom);
    const own = button.getBoundingClientRect();
    const shown = Math.min(own.bottom, bottom) - Math.max(own.top, top);
    if (own.height > bottom - top) return bottom > top && shown >= bottom - top - EDGE_FADE_PX - 1;
    // At the very end there is nowhere further to scroll, however little of the answer the card can show.
    return (own.top >= top - 1 && own.bottom <= bottom + 1) || (scrolls && atEnd && shown > 0);
}

/** Moves a card's warnings into view where they scroll with it, part by part when they are taller than it. True once all of them were seen. */
export function noticeRead(card: HTMLElement, reveal = false): boolean {
    const notice = card.querySelector('.perm-card-notice');
    const view = card.hasAttribute('data-scrolls') ? card : notice?.closest('.perm-card-head');
    if (!notice || !view || card.hasAttribute('data-notice-read')) return true;
    const box = view.getBoundingClientRect();
    const title = view.querySelector('.perm-card-title');
    const top = box.top + (title && !view.querySelector('[data-loose]') && !view.hasAttribute('data-loose') ? title.getBoundingClientRect().height : 0);
    const atEnd = view.scrollHeight - view.clientHeight - view.scrollTop <= 1;
    const hint = view === card && !atEnd ? card.querySelector('.perm-card-down')?.getBoundingClientRect().top : 0;
    const bottom = Math.min(box.bottom, hint || box.bottom);
    const own = notice.getBoundingClientRect();
    const tall = own.height > bottom - top;
    // How far down it was seen without a gap, for as long as it keeps its height.
    const [height, before] = (card.getAttribute('data-notice-seen') ?? '').split(' ').map(Number);
    let seen = tall && height === Math.round(own.height) ? before : 0;
    if (top - own.top <= seen + 1) seen = Math.max(seen, bottom - own.top);
    const read = tall ? seen >= own.height - 1 : own.top >= top - 1 && own.bottom <= bottom + 1;
    if (read) {
        card.setAttribute('data-notice-read', '');
        return true;
    }
    card.setAttribute('data-notice-seen', `${Math.round(own.height)} ${Math.max(0, Math.floor(seen))}`);
    if (reveal) {
        const line = parseFloat(getComputedStyle(notice.firstElementChild ?? notice).lineHeight) || 1;
        // The next part starts on a whole line, so none is read in halves.
        const from = tall ? Math.floor(Math.max(0, seen) / line) * line : 0;
        view.scrollTop += own.top + from - top;
    }
    return false;
}

/** Room over a cut line in which it fades out. */
const CUT_FADE_PX = 3;

/** How far a refusal pinned to the end of a scrolling card covers what is above it, so no line of text shows in part. The heading stays clear. */
export function cutLineCover(card: Element, hint: Element): number {
    if (!card.hasAttribute('data-scrolls')) return 0;
    const edge = hint.getBoundingClientRect().top;
    const title = card.querySelector('.perm-card-title');
    const texts = document.createTreeWalker(card, NodeFilter.SHOW_TEXT);
    const range = document.createRange();
    let from = edge;
    for (let node = texts.nextNode(); node; node = texts.nextNode()) {
        const own = node.parentElement!;
        if (hint.contains(own) || title?.contains(own)) continue;
        range.selectNodeContents(node);
        for (const line of range.getClientRects()) {
            if (line.width > 0 && line.top < edge - 1 && line.bottom > edge + 1) from = Math.min(from, line.top);
        }
    }
    if (from === edge) return 0;
    const heading = title?.getBoundingClientRect().bottom ?? 0;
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
    if (squeezed(card)) return drawn ?? 'small';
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
    return !!allow && !allow.disabled && allow.getAttribute('aria-disabled') !== 'true' && noticeRead(card) && answerInView(card, allow);
}
