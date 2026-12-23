// Copyright(C) 2026 Advanced Micro Devices, Inc. All rights reserved.
// SPDX-License-Identifier: MIT

/** Whether a person can see an approval card right now, so an Allow aimed at it is one they read. */

import { MOBILE_MAX_PX } from './constants';

/** Surfaces that take the whole screen or block what is under them while open. */
const MODAL_COVERS = '[aria-modal="true"], dialog[open], .vs-sheet.is-open';

function hiddenByAncestor(el: Element): boolean {
    return !!el.closest('[aria-hidden="true"], [inert], [hidden]');
}

/** Points a card must own on screen: the middle of what it asks and of its buttons. */
function samplePoints(card: Element): Array<[number, number]> {
    return [card.querySelector('.perm-card-head'), card.querySelector('.perm-card-actions') ?? card]
        .filter((el): el is Element => !!el)
        .map((el) => el.getBoundingClientRect())
        .filter((box) => box.width > 0 && box.height > 0)
        .map((box) => [box.left + box.width / 2, box.top + box.height / 2]);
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
