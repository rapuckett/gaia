// Copyright(C) 2026 Advanced Micro Devices, Inc. All rights reserved.
// SPDX-License-Identifier: MIT

import { useCallback, useEffect, useLayoutEffect, useRef, useState, type RefObject } from 'react';

/** What a call runs or saves, as the card draws it. */
const RUNS = '.perm-card-run, .perm-card-exact, .perm-card-change, .perm-files, .perm-card-listed, [data-testid="perm-image-question"], [data-testid="perm-automation"], [data-testid="perm-calendar"]';
/** Enough of it to read: a label and two lines. */
const FIRST_LINES_PX = 64;
const FADE_PX = 24;
/** The least of the rows under the body worth scrolling in: two lines clear of the fades. */
const REST_PX = 72;
/** A heading taller than this many lines scrolls with the body instead of holding its top. */
const PINNED_TITLE_LINES = 3;
/** Room to spare before a card that scrolls as one block goes back to scrolling inside, so it can't flip to and fro. */
const BACK_PX = 24;

/** The least of the body that still shows the heading and the first lines of what runs. */
function headFloor(head: HTMLElement): number {
    const runs = head.querySelector(RUNS) ?? head.querySelector('.perm-card-command, .perm-card-title');
    if (!runs) return head.scrollHeight;
    const box = runs.getBoundingClientRect();
    const floor = box.top - head.getBoundingClientRect().top + head.scrollTop + Math.min(box.height, FIRST_LINES_PX) + FADE_PX;
    return Math.ceil(Math.min(head.scrollHeight, floor));
}

/** The least of the rows under the body: enough to show the tallest button in them whole. */
function restFloor(rest: HTMLElement): number {
    const buttons = [...rest.querySelectorAll<HTMLElement>('.perm-btn')].map((el) => el.offsetHeight + 2 * FADE_PX);
    return Math.min(rest.scrollHeight, Math.max(REST_PX, ...buttons));
}

/** The height the card needs with its scrolling rows at their floors and every other row whole. */
function neededHeight(card: HTMLElement, port: HTMLElement, floors: Map<Element, number>): number {
    const rows = [...port.children, ...card.children].filter((el): el is HTMLElement => {
        if (el === port || !(el instanceof HTMLElement)) return false;
        const { position, display } = getComputedStyle(el);
        return position !== 'absolute' && display !== 'none';
    });
    const style = getComputedStyle(card);
    const px = (value: string) => parseFloat(value) || 0;
    const frame = px(style.paddingTop) + px(style.paddingBottom) + px(style.borderTopWidth) + px(style.borderBottomWidth);
    return frame + px(style.rowGap) * (rows.length - 1) + rows.reduce((sum, el) => sum + (floors.get(el) ?? el.offsetHeight), 0);
}

/** Lays the card out for its room, marks each scroll edge with more past it, and says whether anything is still below. */
function fit(card: HTMLElement): boolean {
    const port = card.querySelector<HTMLElement>('.perm-card-port');
    const head = card.querySelector<HTMLElement>('.perm-card-head');
    const title = head?.querySelector<HTMLElement>('.perm-card-title');
    const rest = card.querySelector<HTMLElement>('.perm-card-rest');
    if (!port || !head || !title || !rest) return false;
    const floors = new Map<HTMLElement, number>([[head, headFloor(head)], [rest, restFloor(rest)]]);
    const room = parseFloat(getComputedStyle(card).maxHeight);
    const whole = room > 0 && neededHeight(card, port, floors) > room - (card.hasAttribute('data-whole') ? BACK_PX : 0);
    card.toggleAttribute('data-whole', whole);
    for (const [el, floor] of floors) el.style.minHeight = whole || !floor ? '' : `${floor}px`;
    const line = parseFloat(getComputedStyle(title).lineHeight) || 0;
    const loose = whole || (line > 0 && title.offsetHeight > line * PINNED_TITLE_LINES + 2);
    head.toggleAttribute('data-loose', loose);
    // A pinned heading covers the body's top: the fade and a focused row start below it.
    head.style.setProperty('--perm-pinned', loose ? '0px' : `${title.offsetHeight}px`);
    head.style.scrollPaddingTop = loose ? '' : `${title.offsetHeight + FADE_PX}px`;
    let more = false;
    for (const box of card.querySelectorAll<HTMLElement>('.perm-card-port, .perm-card-head, .perm-card-rest, pre, .perm-card-diff')) {
        const below = box.scrollHeight - box.clientHeight - box.scrollTop > 1;
        box.toggleAttribute('data-more-above', box.clientHeight > 0 && box.scrollTop > 1);
        box.toggleAttribute('data-more-below', below);
        more ||= below;
    }
    return more;
}

/**
 * Keeps an approval card readable in the room it has: the body scrolls under its heading, and where that would leave
 * less than the first lines of what runs above the answers, the whole card scrolls as one block. `more` is true while anything is below.
 */
export function useCardFit(ref: RefObject<HTMLElement | null>): { more: boolean; refit: () => boolean } {
    const [more, setMore] = useState(false);
    const frame = useRef(0);
    const refit = useCallback(() => {
        const next = !!ref.current && fit(ref.current);
        setMore(next);
        return next;
    }, [ref]);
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
            for (const el of [card, ...card.querySelectorAll('.perm-card-port > *, .perm-card-text, pre')]) sized?.observe(el);
        };
        watch();
        const changed = new MutationObserver(() => { watch(); later(); });
        changed.observe(card, { childList: true, subtree: true, characterData: true });
        card.addEventListener('scroll', refit, { capture: true, passive: true });
        window.addEventListener('resize', refit);
        later();
        return () => {
            cancelAnimationFrame(frame.current);
            sized?.disconnect();
            changed.disconnect();
            card.removeEventListener('scroll', refit, { capture: true });
            window.removeEventListener('resize', refit);
        };
    }, [ref, refit]);
    return { more, refit };
}
