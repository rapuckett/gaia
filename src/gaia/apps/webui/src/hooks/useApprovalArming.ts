// Copyright(C) 2026 Advanced Micro Devices, Inc. All rights reserved.
// SPDX-License-Identifier: MIT

import { useCallback, useEffect, useRef, useState } from 'react';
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
}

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
 * APPROVAL_ARM_MS (armed by APPROVAL_ARM_CAP_MS after first paint, whatever moves); a keyboard or screen reader
 * click, `detail` 0, counts at once. An allow's wait counts from the first drawn frame, and its press must have begun
 * after that wait and in it; 'deny' counts from the commit. `buttons` are measured; a resize of any `watched` element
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
    /** The wait the pointer now down may answer, 0 for none; null without a press. */
    const press = useRef<number | null>(null);
    const [armed, setArmed] = useState(false);
    const [early, setEarly] = useState<D | null>(null);
    // `armed`: its press began too early though the buttons are armed by now, so the caption stays its whole time.
    const [heldBack, setHeldBack] = useState<'waiting' | 'armed' | null>(null);
    const heldTimer = useRef<ReturnType<typeof setTimeout> | undefined>(undefined);
    useEffect(() => () => clearTimeout(heldTimer.current), []);
    const rearmRef = useRef<(full?: boolean) => void>(() => {});
    const measure = useRef(buttons);
    const observe = useRef(watched);
    useEffect(() => {
        let denyTimer: ReturnType<typeof setTimeout> | undefined;
        let stopWait = () => {};
        let where: ButtonsBox[] = [];
        const shown = performance.now();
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
                length: () => {
                    const now = Date.now();
                    firstPaint ??= now;
                    if (owed) fullUntil = now + APPROVAL_ARM_MS;
                    owed = false;
                    return Math.max(fullUntil - now, armedOnce ? APPROVAL_ARM_MS : armDelay(now - firstPaint));
                },
                over: () => { armedOnce = true; },
            };
        };
        const allows = waits();
        const denies = waits();
        let due = Infinity;
        const rearm = (full?: boolean) => {
            if (full) { allows.owe(); denies.owe(); }
            turn.current += 1;
            ready.current = false;
            denyReady.current = false;
            setArmed(false);
            clearTimeout(denyTimer);
            stopWait();
            where = place();
            denyTimer = setTimeout(() => {
                denyReady.current = true;
                denies.over();
                setEarly((was) => (was === 'deny' ? null : was));
            }, denies.length());
            stopWait = afterDrawnFrame(onDrawnFrame, allows.length, (at) => {
                due = at;
                ready.current = true;
                allows.over();
                setArmed(true);
                setEarly(null);
            });
        };
        rearmRef.current = rearm;
        // Only an actual move of the buttons restarts the wait.
        const moved = () => {
            const now = place();
            if (now.some((box, i) => buttonsMoved(where[i] ?? null, box))) rearm();
        };
        // By the press's own time: a busy window may end the wait before it hears of a press made during it.
        const down = (e: PointerEvent) => {
            const at = e.timeStamp;
            const known = at >= shown && at <= performance.now();
            press.current = ready.current && (!known || at >= due) ? turn.current : 0;
        };
        const up = () => { press.current = null; };
        rearm();
        document.addEventListener('pointerdown', down, true);
        // After the buttons' own handlers: a press that ended elsewhere is over too.
        document.addEventListener('click', up);
        const resized = typeof ResizeObserver !== 'undefined' ? new ResizeObserver(moved) : null;
        for (const el of observe.current()) if (el) resized?.observe(el);
        return () => {
            clearTimeout(denyTimer);
            stopWait();
            document.removeEventListener('pointerdown', down, true);
            document.removeEventListener('click', up);
            resized?.disconnect();
        };
    }, []);
    const rearm = useCallback((full?: boolean) => rearmRef.current(full), []);
    const accepts = useCallback((e: ApprovalClick, decision: D) => {
        const began = e.byKey ? null : press.current;
        press.current = null;
        if (e.detail === 0) return true;
        if (decision === 'deny' ? denyReady.current : ready.current && (began === null || began === turn.current)) return true;
        if (!ready.current) setEarly(decision);
        setHeldBack(ready.current ? 'armed' : 'waiting');
        clearTimeout(heldTimer.current);
        heldTimer.current = setTimeout(() => setHeldBack(null), HELD_BACK_MS);
        return false;
    }, []);
    return { armed, rearm, early, waitShown: heldBack === 'armed' || (heldBack === 'waiting' && !armed), accepts };
}
