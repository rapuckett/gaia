// Copyright(C) 2026 Advanced Micro Devices, Inc. All rights reserved.
// SPDX-License-Identifier: MIT

import { APPROVAL_ARM_CAP_MS } from './permissionPrompts.core';

/** Calls back once what was just committed is drawn; returns how to call it off. */
export type OnDrawnFrame = (drawn: () => void) => () => void;

/**
 * Calls `done` once what was just committed has been on the screen for `ms()`, counted from its first drawn frame, or
 * from APPROVAL_ARM_CAP_MS after now where no frame is reported. `due` is when that was, on `performance.now()`'s
 * clock: a busy app runs its timers late. Returns how to call it off. `ms` is asked as the count starts.
 */
export function afterDrawnFrame(onDrawnFrame: OnDrawnFrame, ms: () => number, done: (due: number) => void): () => void {
    let timer: ReturnType<typeof setTimeout> | undefined;
    let over = false;
    const count = () => {
        if (over) return;
        clearTimeout(timer);
        const wait = ms();
        const due = performance.now() + wait;
        timer = setTimeout(() => {
            over = true;
            done(due);
        }, wait);
    };
    timer = setTimeout(count, APPROVAL_ARM_CAP_MS);
    // A frame reported after that limit still starts the count over: nothing was on the screen until then.
    const cancel = onDrawnFrame(count);
    return () => {
        over = true;
        clearTimeout(timer);
        cancel();
    };
}
