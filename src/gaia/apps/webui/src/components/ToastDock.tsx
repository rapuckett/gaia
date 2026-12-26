// Copyright(C) 2026 Advanced Micro Devices, Inc. All rights reserved.
// SPDX-License-Identifier: MIT

import { createPortal } from 'react-dom';
import type { ReactNode } from 'react';
import { enteringAnimations } from '../utils/approvalCover';
import { durationMs } from '../utils/motion';

const GAP = 8;
const LIFTED = 'is-lifted';
const MESSAGES = '.toast, .undo-bar, .mem-toast';
/** The dock follows a card that moves in steps up to this; a longer way it fades across. */
const STEP_PX = 24;
export const TOAST_DOCK_EVENT = 'gaia:toast-dock';

/**
 * Publishes the room the dock takes on a phone (`--toast-dock-h`), so the transcript, or the page when no
 * composer is on screen (`--toast-reserve`), ends above the toasts instead of running under them.
 */
export function syncToastDock(): void {
    const el = document.getElementById('toast-dock');
    const root = document.documentElement;
    // Above a card the dock takes no room from the page: that would push the card down.
    const floating = !!el && !el.classList.contains(LIFTED) && getComputedStyle(el).position === 'fixed';
    const shown = floating && el.offsetHeight > 0;
    const noComposer = root.style.getPropertyValue('--toast-floor') === '';
    root.style.setProperty('--toast-dock-h', `${shown ? el.offsetHeight + GAP : 0}px`);
    root.style.setProperty('--toast-reserve', `${shown && noComposer ? Math.round(window.innerHeight - el.getBoundingClientRect().top + GAP) : 0}px`);
    window.dispatchEvent(new Event(TOAST_DOCK_EVENT));
}

/** The open approval card the dock keeps clear of. */
let card: HTMLElement | null = null;
let moving = false;
let hadMessages = false;
let at = { bottom: 0, left: 0 };

/** Just above the card, or at the very top of the window where that is too little room. */
function spot(el: HTMLElement, over: HTMLElement) {
    const { top, left, width } = over.getBoundingClientRect();
    return {
        bottom: Math.floor(Math.min(window.innerHeight - top + GAP, window.innerHeight - Math.ceil(el.getBoundingClientRect().height))),
        left: Math.round(left),
        width: Math.round(width),
    };
}

function put(el: HTMLElement): void {
    el.style.removeProperty('--toast-floor');
    el.classList.toggle(LIFTED, !!card);
    if (!card) return;
    const { bottom, left, width } = spot(el, card);
    at = { bottom, left };
    el.style.setProperty('--toast-lift', `${bottom}px`);
    el.style.setProperty('--toast-lift-left', `${left}px`);
    el.style.setProperty('--toast-lift-w', `${width}px`);
}

/** Fades the messages out where they are, and in again at their new place. */
async function moveAcross(el: HTMLElement, shown: HTMLElement[]): Promise<void> {
    moving = true;
    // The card pushes the composer's edge up at once; they stay where they are until they have faded.
    el.style.setProperty('--toast-floor', getComputedStyle(el).getPropertyValue('--toast-floor'));
    const duration = durationMs('--duration-fast');
    const out = shown.map((message) => message.animate([{}, { opacity: 0 }], { duration, fill: 'forwards' }));
    await Promise.allSettled(out.map((a) => a.finished));
    // Where a card that is still growing in will end is known once it has.
    await Promise.allSettled(enteringAnimations(card).map((a) => a.finished));
    el.classList.add('is-moving');
    put(el);
    const back = [...el.querySelectorAll<HTMLElement>(MESSAGES)].map((message) => message.animate([{ opacity: 0 }, {}], { duration }));
    for (const a of out) a.cancel();
    await Promise.allSettled(back.map((a) => a.finished));
    // The change of class is what an approval card looks again at.
    el.classList.remove('is-moving');
    moving = false;
    placeToasts();
    syncToastDock();
}

/** Puts the dock where its messages belong now. */
function placeToasts(): void {
    const el = document.getElementById('toast-dock');
    if (!el || moving) return;
    const shown = [...el.querySelectorAll<HTMLElement>(MESSAGES)];
    const arrived = !hadMessages;
    hadMessages = shown.length > 0;
    const switching = el.classList.contains(LIFTED) !== !!card;
    if (!switching && !card) return;
    if (shown.length && typeof shown[0].animate === 'function') {
        const next = !switching && !arrived && card ? spot(el, card) : null;
        if (switching || (next && Math.max(Math.abs(next.bottom - at.bottom), Math.abs(next.left - at.left)) > STEP_PX)) {
            void moveAcross(el, shown);
            return;
        }
    }
    put(el);
}

/** While `over` is open, keeps every message above it. Returns what puts them back. */
export function liftToasts(over: HTMLElement): () => void {
    card = over;
    placeToasts();
    const sized = typeof ResizeObserver === 'undefined' ? null : new ResizeObserver(placeToasts);
    // What grows above or below the card moves it without resizing it.
    for (let box: HTMLElement | null = over; box && box !== document.body; box = box.parentElement) sized?.observe(box);
    window.addEventListener('resize', placeToasts);
    void Promise.allSettled(enteringAnimations(over).map((a) => a.finished)).then(() => { if (card === over) placeToasts(); });
    return () => {
        sized?.disconnect();
        window.removeEventListener('resize', placeToasts);
        if (card === over) card = null;
        // The next card, if one follows at once, has taken over by then.
        queueMicrotask(placeToasts);
    };
}

/** One place floating toasts live, so on a phone they stack above the composer instead of landing on a control, and above an open approval card at every size. */
function dock(): HTMLElement {
    let el = document.getElementById('toast-dock');
    if (!el) {
        el = document.createElement('div');
        el.id = 'toast-dock';
        el.className = 'toast-dock';
        document.body.append(el);
        if (typeof ResizeObserver !== 'undefined') new ResizeObserver(() => { placeToasts(); syncToastDock(); }).observe(el);
        placeToasts();
    }
    return el;
}

export function InToastDock({ children }: { children: ReactNode }) {
    return createPortal(children, dock());
}
