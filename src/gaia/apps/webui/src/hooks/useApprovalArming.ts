// Copyright(C) 2026 Advanced Micro Devices, Inc. All rights reserved.
// SPDX-License-Identifier: MIT

import { useCallback, useEffect, useRef, useState } from 'react';
import { APPROVAL_ARM_MS, armDelay, buttonsMoved, type ButtonsBox } from '../utils/permissionPrompts.core';

/** How long an early tap's "read it first" caption stays before it goes again. */
export const HELD_BACK_MS = 1500;

export interface ApprovalArming<D> {
    /** True once the buttons have been still for APPROVAL_ARM_MS. */
    armed: boolean;
    /** Starts the wait again, e.g. when something the observers can't see moved the buttons. `full`: never cut short. */
    rearm: (full?: boolean) => void;
    /** The decision an early tap pressed, shown pressed until the buttons arm. */
    early: D | null;
    /** Whether the "read it first" caption shows. */
    waitShown: boolean;
    /** Whether a click may answer now; an early mouse or touch click is held back and shown, never kept. */
    accepts: (e: { detail: number }, decision: D) => boolean;
}

/**
 * The approval buttons' arm wait. A mouse or touch click counts only once the buttons have been still for
 * APPROVAL_ARM_MS (armed by APPROVAL_ARM_CAP_MS after first paint, whatever moves); a keyboard or screen reader
 * click, `detail` 0, counts at once. `buttons` are measured; a resize of any `watched` element that moves one
 * restarts the wait. Both are read once, on mount.
 */
export function useApprovalArming<D>(
    buttons: () => Element | null | undefined | Array<Element | null | undefined>,
    watched: () => Array<Element | null | undefined>,
): ApprovalArming<D> {
    // A ref for the check, so a click in the same frame as a move reads it disarmed; state only marks the buttons.
    const ready = useRef(false);
    const [armed, setArmed] = useState(false);
    const [early, setEarly] = useState<D | null>(null);
    const [heldBack, setHeldBack] = useState(false);
    const heldTimer = useRef<ReturnType<typeof setTimeout> | undefined>(undefined);
    useEffect(() => () => clearTimeout(heldTimer.current), []);
    const rearmRef = useRef<(full?: boolean) => void>(() => {});
    const measure = useRef(buttons);
    const observe = useRef(watched);
    useEffect(() => {
        let timer: ReturnType<typeof setTimeout> | undefined;
        let where: ButtonsBox[] = [];
        const firstPaint = Date.now();
        let armedOnce = false;
        // Until then a full wait is owed, whatever restarts it meanwhile.
        let fullUntil = 0;
        const place = (): ButtonsBox[] => [measure.current()].flat().filter((el): el is Element => !!el).map((el) => {
            const { top, left, width, height } = el.getBoundingClientRect();
            return { top, left, width, height };
        });
        const rearm = (full?: boolean) => {
            if (full) fullUntil = Date.now() + APPROVAL_ARM_MS;
            ready.current = false;
            setArmed(false);
            clearTimeout(timer);
            where = place();
            timer = setTimeout(() => {
                ready.current = true;
                armedOnce = true;
                setArmed(true);
                setEarly(null);
            }, Math.max(fullUntil - Date.now(), armedOnce ? APPROVAL_ARM_MS : armDelay(Date.now() - firstPaint)));
        };
        rearmRef.current = rearm;
        // Only an actual move of the buttons restarts the wait.
        const moved = () => {
            const now = place();
            if (now.some((box, i) => buttonsMoved(where[i] ?? null, box))) rearm();
        };
        rearm();
        const resized = typeof ResizeObserver !== 'undefined' ? new ResizeObserver(moved) : null;
        for (const el of observe.current()) if (el) resized?.observe(el);
        return () => {
            clearTimeout(timer);
            resized?.disconnect();
        };
    }, []);
    const rearm = useCallback((full?: boolean) => rearmRef.current(full), []);
    const accepts = useCallback((e: { detail: number }, decision: D) => {
        if (e.detail === 0 || ready.current) return true;
        setEarly(decision);
        setHeldBack(true);
        clearTimeout(heldTimer.current);
        heldTimer.current = setTimeout(() => setHeldBack(false), HELD_BACK_MS);
        return false;
    }, []);
    return { armed, rearm, early, waitShown: heldBack && !armed, accepts };
}
