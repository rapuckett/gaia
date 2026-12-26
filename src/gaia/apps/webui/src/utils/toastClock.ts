// Copyright(C) 2026 Advanced Micro Devices, Inc. All rights reserved.
// SPDX-License-Identifier: MIT

import { TOASTS_PLACED } from './approvalCover';

/** On a message that waits for its turn above an approval card (ToastDock.tsx). */
export const WAITING = 'data-waiting';
export const isWaiting = (message: Element) => message.hasAttribute(WAITING);

/** Calls `done` once `message` has been on screen for `ms`: the time it waits for its turn doesn't count. Returns what cancels it. */
export function afterShown(message: () => Element | null, ms: number, done: () => void): () => void {
    let left = ms;
    let since: number | null = null;
    let timer: ReturnType<typeof setTimeout> | undefined;
    const stop = () => {
        clearTimeout(timer);
        window.removeEventListener(TOASTS_PLACED, turn);
    };
    const turn = () => {
        const el = message();
        const waiting = !!el && isWaiting(el);
        if (waiting && since !== null) {
            clearTimeout(timer);
            left -= Date.now() - since;
            since = null;
        } else if (!waiting && since === null) {
            since = Date.now();
            timer = setTimeout(() => { stop(); done(); }, Math.max(0, left));
        }
    };
    window.addEventListener(TOASTS_PLACED, turn);
    turn();
    return stop;
}
