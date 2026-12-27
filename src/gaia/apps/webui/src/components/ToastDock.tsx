// Copyright(C) 2026 Advanced Micro Devices, Inc. All rights reserved.
// SPDX-License-Identifier: MIT

import { createPortal } from 'react-dom';
import type { ReactNode } from 'react';
import { enteringAnimations, TOASTS_PLACED } from '../utils/approvalCover';
import { durationMs } from '../utils/motion';
import { HELD, isWaiting, WAITING } from '../utils/toastClock';

const GAP = 8;
const LIFTED = 'is-lifted';
const MESSAGES = '.toast, .undo-toast, .mem-toast';
/** The dock follows a card that moves in steps up to this; a longer way it fades across. */
const STEP_PX = 24;
/** The style sheet's breakpoint below which the dock spans the window. */
const PHONE_DOCK_PX = 480;
/** One line of a message with its padding. */
const MIN_MESSAGE_PX = 44;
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
/** When each message came, or last changed its words. */
let arrivals = 0;
const came = new WeakMap<HTMLElement, number>();
let at = { bottom: 0, left: 0 };

/** Where a message `wide` px wide may start: under the title bar strip if it would touch the window's own buttons. */
function ceilingFor(el: HTMLElement, over: DOMRect): number {
    const style = getComputedStyle(el);
    // The style sheet puts the buttons' widths here, where they compute to px.
    const fromLeft = parseFloat(style.scrollMarginLeft) || 0;
    const fromRight = parseFloat(style.scrollMarginRight) || 0;
    const wide = Math.max(0, ...messagesIn(el).map((message) => message.offsetWidth));
    const centre = window.innerWidth <= PHONE_DOCK_PX ? window.innerWidth / 2 : over.left + over.width / 2;
    const touches = (fromLeft > 0 && centre - wide / 2 < fromLeft) || (fromRight > 0 && centre + wide / 2 > window.innerWidth - fromRight);
    return touches ? parseFloat(style.getPropertyValue('--titlebar-h')) || 0 : 0;
}

/** The top of the first answer in view, else the card's own end: no message reaches past it. */
function answersTop(over: HTMLElement): number {
    const own = over.getBoundingClientRect();
    const tops = [...over.querySelectorAll('.perm-card-actions .perm-btn, .perm-card-head .perm-btn.is-primary')]
        .map((button) => button.getBoundingClientRect())
        .filter((box) => box.height > 0 && box.top >= own.top && box.top < own.bottom)
        .map((box) => box.top);
    return Math.min(window.innerHeight, own.bottom, ...tops);
}

/** Just above the card, or at the top of the window where that is too little room, its height limited to end above the answers. */
function spot(el: HTMLElement, over: HTMLElement) {
    const box = over.getBoundingClientRect();
    const ceiling = ceilingFor(el, box);
    const room = Math.max(MIN_MESSAGE_PX, Math.floor(answersTop(over) - GAP - ceiling));
    const height = Math.min(Math.ceil(el.getBoundingClientRect().height), room);
    return {
        bottom: Math.floor(Math.min(window.innerHeight - box.top + GAP, window.innerHeight - ceiling - height)),
        left: Math.round(box.left),
        width: Math.round(box.width),
        room,
    };
}

const messagesIn = (el: HTMLElement) => [...el.querySelectorAll<HTMLElement>(MESSAGES)];

/** The messages to show: all of them, or one where the room above the card can't hold them all. */
function turns(all: HTMLElement[]): HTMLElement[] {
    if (!card || all.length < 2) return all;
    const height = all.reduce((sum, message) => sum + message.offsetHeight + GAP, -GAP);
    const over = card.getBoundingClientRect();
    const dockEl = document.getElementById('toast-dock');
    if (height <= over.top - (dockEl ? ceilingFor(dockEl, over) : 0)) return all;
    // Undo has seconds to be used, so it never waits; nor does a message someone is on.
    const first = all.find((message) => message.matches('.undo-toast'))
        ?? all.find((message) => !isWaiting(message) && message.matches(':hover, :focus-within'))
        ?? all.reduce((a, b) => ((came.get(b) ?? 0) > (came.get(a) ?? 0) ? b : a));
    return [first];
}

/** Set on a message whose text doesn't all show: it can then be scrolled and closed, and takes the pointer. */
const CUT = 'data-cut';

function hold(message: Element, on: boolean): void {
    if (message.hasAttribute(HELD) === on) return;
    message.toggleAttribute(HELD, on);
    window.dispatchEvent(new Event(TOASTS_PLACED));
}

const overflows = (box: HTMLElement) => box.scrollHeight - box.clientHeight > 1;

/** Marks the messages whose text is cut, and lets the keyboard reach what scrolls in them. */
function markCut(el: HTMLElement): void {
    for (const message of messagesIn(el)) {
        if (message.matches('.undo-bar')) continue;
        const text = message.querySelector<HTMLElement>(':scope > .toast-text');
        const cut = !isWaiting(message) && (overflows(message) || (!!text && overflows(text)));
        message.toggleAttribute(CUT, cut);
        const scroller = text ?? message;
        if (cut) scroller.tabIndex = 0;
        else {
            scroller.removeAttribute('tabindex');
            hold(message, false);
        }
    }
}

/** Keeps a cut message on screen while the pointer or the focus is in it. */
function holdWhileRead(el: HTMLElement): void {
    const cutAt = (e: Event) => (e.target as Element).closest<HTMLElement>(`[${CUT}]`);
    const left = (e: Event, message: Element) => !message.contains((e as FocusEvent).relatedTarget as Node | null);
    for (const type of ['pointerover', 'focusin']) {
        el.addEventListener(type, (e) => { const message = cutAt(e); if (message) hold(message, true); });
    }
    el.addEventListener('pointerout', (e) => {
        const message = cutAt(e);
        if (message && left(e, message) && !message.contains(document.activeElement)) hold(message, false);
    });
    el.addEventListener('focusout', (e) => {
        const message = cutAt(e);
        if (message && left(e, message) && !message.matches(':hover')) hold(message, false);
    });
}

/** Hides a message until its turn, or shows it. It stays in the page, so a screen reader hears it once, as it comes. */
function wait(message: HTMLElement, on: boolean): void {
    if (isWaiting(message) === on) return;
    message.toggleAttribute(WAITING, on);
    // The Undo bar only waits for the fade before it, and may have been given the focus.
    if (message.matches('.undo-toast')) return;
    for (const button of message.querySelectorAll('button')) {
        if (on) button.tabIndex = -1;
        else button.removeAttribute('tabindex');
    }
    if (on && message.contains(document.activeElement)) (document.activeElement as HTMLElement).blur();
}

function put(el: HTMLElement): void {
    const all = messagesIn(el);
    const shown = turns(all);
    for (const message of all) wait(message, !shown.includes(message));
    el.classList.toggle('is-one', shown.length < all.length);
    place(el);
    markCut(el);
    window.dispatchEvent(new Event(TOASTS_PLACED));
}

function place(el: HTMLElement): void {
    el.style.removeProperty('--toast-floor');
    el.classList.toggle(LIFTED, !!card);
    if (!card) return;
    const { bottom, left, width, room } = spot(el, card);
    el.style.setProperty('--toast-room', `${room}px`);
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
    const back = messagesIn(el).filter((message) => !isWaiting(message)).map((message) => message.animate([{ opacity: 0 }, {}], { duration }));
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
    if (!el) return;
    const all = messagesIn(el);
    const fresh = all.filter((message) => !came.has(message));
    for (const message of fresh) came.set(message, ++arrivals);
    const next = turns(all);
    const crowded = next.length < all.length;
    // One that comes while another shows is hidden from the start, until that one has faded or gone.
    if (crowded && fresh.length < all.length) {
        for (const message of fresh) wait(message, true);
        if (fresh.length) window.dispatchEvent(new Event(TOASTS_PLACED));
    }
    if (moving) return;
    const shown = all.filter((message) => !isWaiting(message));
    const arrived = !hadMessages;
    hadMessages = all.length > 0;
    const switching = el.classList.contains(LIFTED) !== !!card;
    if (!switching && !card) {
        markCut(el);
        return;
    }
    if (all.length && typeof all[0].animate === 'function') {
        const to = !switching && !arrived && card ? spot(el, card) : null;
        const turned = !arrived && all.some((message) => isWaiting(message) === next.includes(message));
        if (switching || turned || (to && Math.max(Math.abs(to.bottom - at.bottom), Math.abs(to.left - at.left)) > STEP_PX)) {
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
        // Before the page is drawn, so one that has to wait is never seen first.
        new MutationObserver((changes) => {
            for (const { target } of changes) {
                const message = (target instanceof Element ? target : target.parentElement)?.closest<HTMLElement>(MESSAGES);
                if (message && came.has(message)) came.set(message, ++arrivals);
            }
            placeToasts();
        }).observe(el, { childList: true, characterData: true, subtree: true });
        holdWhileRead(el);
        window.addEventListener('resize', placeToasts);
        for (const left of ['pointerout', 'focusout']) el.addEventListener(left, () => { if (card) requestAnimationFrame(placeToasts); });
        if (typeof ResizeObserver !== 'undefined') new ResizeObserver(() => { placeToasts(); syncToastDock(); }).observe(el);
        placeToasts();
    }
    return el;
}

export function InToastDock({ children }: { children: ReactNode }) {
    return createPortal(children, dock());
}
