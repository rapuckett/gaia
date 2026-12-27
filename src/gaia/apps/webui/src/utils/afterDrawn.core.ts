// Copyright(C) 2026 Advanced Micro Devices, Inc. All rights reserved.
// SPDX-License-Identifier: MIT

import { APPROVAL_ARM_CAP_MS } from './permissionPrompts.core';

/** Calls back once what was just committed is drawn; returns how to call it off. */
export type OnDrawnFrame = (drawn: () => void) => () => void;

export interface DrawnWait {
    /** The length of the count that starts now; `drawn`: from a frame, not from the limit. */
    ms: (drawn: boolean) => number;
    /** The count is over. `due` is when it was, on `performance.now()`'s clock: a busy app runs its timers late. */
    done: (due: number, drawn: boolean) => void;
    /** The first frame came only after `done`: nothing had been on the screen, and the count starts over. */
    undone: () => void;
}

/**
 * Counts how long what was just committed has been on the screen, from its first drawn frame. Where none is reported it
 * counts from APPROVAL_ARM_CAP_MS after now, so a screen reader or a key still gets its answer; a frame after that takes
 * it back. Returns how to call it off.
 */
export function afterDrawnFrame(onDrawnFrame: OnDrawnFrame, { ms, done, undone }: DrawnWait): () => void {
    let timer: ReturnType<typeof setTimeout> | undefined;
    let live = true;
    let seen = false;
    let over = false;
    const count = (drawn: boolean) => {
        if (!live || seen) return;
        seen = drawn;
        clearTimeout(timer);
        if (over) undone();
        over = false;
        const wait = ms(drawn);
        const due = performance.now() + wait;
        timer = setTimeout(() => {
            over = true;
            done(due, drawn);
        }, wait);
    };
    timer = setTimeout(() => count(false), APPROVAL_ARM_CAP_MS);
    const cancel = onDrawnFrame(() => count(true));
    return () => {
        live = false;
        clearTimeout(timer);
        cancel();
    };
}
