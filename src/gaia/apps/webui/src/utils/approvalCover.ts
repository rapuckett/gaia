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

/**
 * Points a card must own on screen: the middle and corners of what it asks, of its
 * buttons, and of each box showing what runs, where that box shows inside the card.
 */
function samplePoints(card: Element): Array<[number, number]> {
    const head = card.querySelector('.perm-card-head');
    let headBox: Box | undefined = head?.getBoundingClientRect();
    let actions: Box | undefined = (card.querySelector('.perm-card-actions') ?? card).getBoundingClientRect();
    // A card that scrolls as a whole has parts out of its own view: only what shows is sampled.
    if (card.hasAttribute('data-scrolls')) {
        const own = card.getBoundingClientRect();
        headBox = headBox && (clip(headBox, own) ?? undefined);
        actions = clip(actions, own) ?? undefined;
    }
    const boxes: Box[] = [headBox, actions]
        .filter((box): box is Box => !!box && box.right - box.left > 0 && box.bottom - box.top > 0);
    for (const run of card.querySelectorAll('.perm-card-run')) {
        const shown = headBox ? clip(run.getBoundingClientRect(), headBox) : null;
        if (shown) boxes.push(shown);
    }
    return boxes.flatMap(boxPoints);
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
 * Why the card can't be seen: something (a dialog, Settings, a drawer, a sheet) hides it or sits over it, or the
 * window has no room for it. Null while it can.
 */
export function approvalCardHidden(card: Element): 'covered' | 'small' | null {
    if (!card.isConnected || hiddenByAncestor(card) || coverOf(card)) return 'covered';
    if (squeezed(card)) return 'small';
    if (typeof document.elementFromPoint !== 'function') return null;
    const own = card.getBoundingClientRect();
    let small = false;
    for (const [x, y] of samplePoints(card)) {
        const top = document.elementFromPoint(x, y);
        const offScreen = x < 0 || y < 0 || x >= window.innerWidth || y >= window.innerHeight;
        if (!offScreen && (!top || card.contains(top))) continue;
        // Out of the window, or cut off by the card's own edge: no room for it, rather than something over it.
        if (!offScreen && x >= own.left && x <= own.right && y >= own.top && y <= own.bottom) return 'covered';
        small = true;
    }
    return small ? 'small' : null;
}

/** True when the card is hidden, squeezed, off screen, or something sits over it. */
export const approvalCardCovered = (card: Element): boolean => approvalCardHidden(card) !== null;

/**
 * Calls `uncovered` whenever something over the card starts to go away or has gone, and on a press that lands on
 * something over it. Returns what stops the watch.
 */
export function watchCovers(card: Element, uncovered: () => void): () => void {
    const look = (): 'open' | 'leaving' | 'over' | null => coverOf(card)
        // A card still growing in is cut off by its own entrance.
        ?? (!card.closest('.presence.is-entering') && approvalCardHidden(card) === 'covered' ? 'over' : null);
    let was = look();
    let frame = 0;
    const check = () => {
        const now = look();
        const gone = was !== null && now !== was && now !== 'open';
        was = now;
        if (gone) uncovered();
    };
    const changed = new MutationObserver(() => {
        check();
        // Once more when the change has been laid out.
        cancelAnimationFrame(frame);
        frame = requestAnimationFrame(check);
    });
    changed.observe(document.body, { childList: true, subtree: true, attributes: true, attributeFilter: ['class', 'open', 'hidden', 'inert', 'aria-hidden', 'aria-modal'] });
    const pressed = (e: MouseEvent) => {
        if (!(e.target instanceof Node) || card.contains(e.target)) return;
        const { left, right, top, bottom } = card.getBoundingClientRect();
        if (e.clientX > left && e.clientX < right && e.clientY > top && e.clientY < bottom) uncovered();
    };
    document.addEventListener('pointerdown', pressed, true);
    document.addEventListener('click', pressed, true);
    return () => {
        changed.disconnect();
        cancelAnimationFrame(frame);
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
    return !!allow && !allow.disabled && allow.getAttribute('aria-disabled') !== 'true' && answerInView(card, allow);
}
