// Copyright(C) 2026 Advanced Micro Devices, Inc. All rights reserved.
// SPDX-License-Identifier: MIT

import { useCallback, useEffect, useLayoutEffect, useRef, useState } from 'react';
import { afterDrawnFrame } from '../utils/afterDrawn.core';
import { onDrawnFrame } from '../utils/drawnFrame';
import { APPROVAL_ARM_MS, armDelay, buttonsMoved, type ButtonsBox } from '../utils/permissionPrompts.core';

/** How long an early tap's "read it first" caption stays before it goes again. */
export const HELD_BACK_MS = 1500;

export interface ApprovalClick {
    /** The click count: 0 from the keyboard or a screen reader. */
    detail: number;
    /** From the keyboard or a screen reader, though `detail` holds it to the wait: no pointer began it. */
    byKey?: boolean;
    /** The browser's own event, which says whose press it ends. */
    nativeEvent?: object;
}

/** Which pointer an event is from; undefined where the browser's clicks don't say. */
const pointerOf = (e: object | undefined) => (e as { pointerId?: number } | undefined)?.pointerId;

export interface ApprovalArming<D> {
    /** True once an allow may answer. */
    armed: boolean;
    /** Starts the wait again, e.g. when something the observers can't see moved the buttons. `full`: never cut short. */
    rearm: (full?: boolean) => void;
    /** The decision an early tap pressed, shown pressed until the buttons arm. */
    early: D | null;
    /** Whether the "read it first" caption shows. */
    waitShown: boolean;
    /** Whether a click may answer now; a mouse or touch click that began too early is held back and shown, never kept. */
    accepts: (e: ApprovalClick, decision: D) => boolean;
}

/**
 * The approval buttons' arm wait. A mouse or touch click counts only once the buttons have been still for
 * APPROVAL_ARM_MS; a keyboard or screen reader click, `detail` 0, counts at once. 'deny' counts from the commit, and
 * is armed by APPROVAL_ARM_CAP_MS after it, whatever moves. An allow's wait counts from the first drawn frame and
 * starts over when the window is hidden or shown again; its press must have begun after that wait and in it, so a
 * card that keeps moving can hold it longer. `buttons` are measured; a resize of any `watched` element
 * that moves one restarts the wait. Both are read once, on mount.
 */
export function useApprovalArming<D extends string>(
    buttons: () => Element | null | undefined | Array<Element | null | undefined>,
    watched: () => Array<Element | null | undefined>,
): ApprovalArming<D> {
    // Refs for the check, so a click in the same frame as a move reads them disarmed; state only marks the buttons.
    const ready = useRef(false);
    const denyReady = useRef(false);
    // Counts the waits begun: a press and its click must fall in the same one.
    const turn = useRef(0);
    /** Each pointer that came down, the last one last: the wait its press may answer, 0 for none. */
    const presses = useRef(new Map<number | undefined, number>());
    /** When the present allow's wait ended, by `performance.now()`, and whether it was on the screen for it. */
    const opened = useRef({ due: Infinity, drawn: false });
    const [armed, setArmed] = useState(false);
    const [early, setEarly] = useState<D | null>(null);
    // `armed`: its press began too early though the buttons are armed by now, so the caption stays its whole time.
    const [heldBack, setHeldBack] = useState<'waiting' | 'armed' | null>(null);
    const heldTimer = useRef<ReturnType<typeof setTimeout> | undefined>(undefined);
    useEffect(() => () => clearTimeout(heldTimer.current), []);
    const rearmRef = useRef<(full?: boolean) => void>(() => {});
    const measure = useRef(buttons);
    const observe = useRef(watched);
    // Before paint, so no press on the card goes unheard.
    useLayoutEffect(() => {
        const taken = presses.current;
        // By the press's own time: a busy window may end the wait before it hears of a press made during it.
        const down = (e: PointerEvent) => {
            const at = e.timeStamp;
            const known = at > 0 && at <= performance.now();
            const { due, drawn } = opened.current;
            taken.delete(e.pointerId);
            taken.set(e.pointerId, ready.current && drawn && (!known || at >= due) ? turn.current : 0);
        };
        const up = (e: MouseEvent) => {
            const id = pointerOf(e);
            if (id === undefined) taken.clear();
            else taken.delete(id);
        };
        document.addEventListener('pointerdown', down, true);
        // After the buttons' own handlers: a press that ended elsewhere is over too.
        document.addEventListener('click', up);
        return () => {
            document.removeEventListener('pointerdown', down, true);
            document.removeEventListener('click', up);
        };
    }, []);
    useEffect(() => {
        let denyTimer: ReturnType<typeof setTimeout> | undefined;
        let stopWait = () => {};
        let where: ButtonsBox[] = [];
        const place = (): ButtonsBox[] => [measure.current()].flat().filter((el): el is Element => !!el).map((el) => {
            const { top, left, width, height } = el.getBoundingClientRect();
            return { top, left, width, height };
        });
        /** The length of a wait that starts now; an allow and Deny each keep their own. */
        const waits = () => {
            let firstPaint: number | null = null;
            let armedOnce = false;
            // Until then a full wait is owed, whatever restarts it meanwhile.
            let fullUntil = 0;
            let owed = false;
            return {
                owe: () => { owed = true; },
                length: (drawn: boolean) => {
                    const now = Date.now();
                    if (drawn) firstPaint ??= now;
                    if (owed) fullUntil = now + APPROVAL_ARM_MS;
                    owed = false;
                    return Math.max(fullUntil - now, armedOnce ? APPROVAL_ARM_MS : armDelay(now - (firstPaint ?? now)));
                },
                over: () => { armedOnce = true; },
            };
        };
        const allows = waits();
        const denies = waits();
        const close = () => {
            turn.current += 1;
            ready.current = false;
            setArmed(false);
        };
        const waitToAllow = () => {
            close();
            stopWait();
            stopWait = afterDrawnFrame(onDrawnFrame, {
                ms: allows.length,
                done: (due, drawn) => {
                    opened.current = { due, drawn };
                    ready.current = true;
                    allows.over();
                    setArmed(true);
                    setEarly(null);
                },
                undone: close,
            });
        };
        const rearm = (full?: boolean) => {
            if (full) { allows.owe(); denies.owe(); }
            denyReady.current = false;
            clearTimeout(denyTimer);
            where = place();
            denyTimer = setTimeout(() => {
                denyReady.current = true;
                denies.over();
                setEarly((was) => (was === 'deny' ? null : was));
            }, denies.length(true));
            waitToAllow();
        };
        // Nothing is read in a hidden window, and the click that brings it back may be the first thing it hears.
        const hiddenOrShown = () => {
            allows.owe();
            waitToAllow();
        };
        rearmRef.current = rearm;
        // Only an actual move of the buttons restarts the wait.
        const moved = () => {
            const now = place();
            if (now.some((box, i) => buttonsMoved(where[i] ?? null, box))) rearm();
        };
        rearm();
        document.addEventListener('visibilitychange', hiddenOrShown);
        const resized = typeof ResizeObserver !== 'undefined' ? new ResizeObserver(moved) : null;
        for (const el of observe.current()) if (el) resized?.observe(el);
        return () => {
            clearTimeout(denyTimer);
            stopWait();
            document.removeEventListener('visibilitychange', hiddenOrShown);
            resized?.disconnect();
        };
    }, []);
    const rearm = useCallback((full?: boolean) => rearmRef.current(full), []);
    const accepts = useCallback((e: ApprovalClick, decision: D) => {
        const id = pointerOf(e.nativeEvent);
        const taken = presses.current;
        // A pointer that came down before the card did is not on record. A click no pointer made has an id of -1, or none.
        const began = e.byKey ? undefined : id === undefined ? [...taken.values()].pop() : taken.get(id) ?? (id > 0 ? 0 : undefined);
        if (id === undefined) taken.clear();
        else taken.delete(id);
        if (e.detail === 0) return true;
        if (decision === 'deny' ? denyReady.current : ready.current && (began === undefined || began === turn.current)) return true;
        if (!ready.current) setEarly(decision);
        setHeldBack(ready.current ? 'armed' : 'waiting');
        clearTimeout(heldTimer.current);
        heldTimer.current = setTimeout(() => setHeldBack(null), HELD_BACK_MS);
        return false;
    }, []);
    return { armed, rearm, early, waitShown: heldBack === 'armed' || (heldBack === 'waiting' && !armed), accepts };
}
