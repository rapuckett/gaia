// Copyright(C) 2026 Advanced Micro Devices, Inc. All rights reserved.
// SPDX-License-Identifier: MIT

/** Whether a person can see an approval card right now, so an Allow aimed at it is one they read. */

import { MOBILE_MAX_PX } from './constants';

/** Surfaces that take the whole screen or block what is under them while open. */
const MODAL_COVERS = '[aria-modal="true"], dialog[open], .vs-sheet.is-open';

function hiddenByAncestor(el: Element): boolean {
    return !!el.closest('[aria-hidden="true"], [inert], [hidden]');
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
    const headBox = head?.getBoundingClientRect();
    // A card that scrolls as one block shows only part of each: what is scrolled away is not covered.
    const port = card.hasAttribute('data-whole') ? card.querySelector('.perm-card-port')?.getBoundingClientRect() : null;
    const inView = (box: Box) => (port ? clip(box, port) : box);
    const boxes: Box[] = [headBox, (card.querySelector('.perm-card-actions') ?? card).getBoundingClientRect()]
        .filter((box): box is DOMRect => !!box && box.width > 0 && box.height > 0)
        .flatMap((box) => inView(box) ?? []);
    for (const run of card.querySelectorAll('.perm-card-run')) {
        const clipped = headBox ? clip(run.getBoundingClientRect(), headBox) : null;
        const shown = clipped && inView(clipped);
        if (shown) boxes.push(shown);
    }
    return boxes.flatMap(boxPoints);
}

/** True when the card is hidden, off screen, or something (a dialog, Settings, a drawer, a sheet) sits over it. */
export function approvalCardCovered(card: Element): boolean {
    if (!card.isConnected || hiddenByAncestor(card)) return true;
    for (const cover of document.querySelectorAll(MODAL_COVERS)) {
        if (cover === card || cover.contains(card) || hiddenByAncestor(cover)) continue;
        return true;
    }
    if (window.matchMedia?.(`(max-width: ${MOBILE_MAX_PX}px)`)?.matches && document.querySelector('.sb.is-open')) return true;
    if (typeof document.elementFromPoint !== 'function') return false;
    for (const [x, y] of samplePoints(card)) {
        if (x < 0 || y < 0 || x >= window.innerWidth || y >= window.innerHeight) return true;
        const top = document.elementFromPoint(x, y);
        if (top && !card.contains(top)) return true;
    }
    return false;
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
    const allow = card.querySelector<HTMLButtonElement>('.perm-card-actions .perm-btn.is-primary');
    return !!allow && !allow.disabled && allow.getAttribute('aria-disabled') !== 'true';
}
