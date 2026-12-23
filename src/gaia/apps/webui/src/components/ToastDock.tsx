// Copyright(C) 2026 Advanced Micro Devices, Inc. All rights reserved.
// SPDX-License-Identifier: MIT

import { createPortal } from 'react-dom';
import type { ReactNode } from 'react';

const GAP = 8;
export const TOAST_DOCK_EVENT = 'gaia:toast-dock';

/**
 * Publishes the room the dock takes on a phone (`--toast-dock-h`), so the transcript, or the page when no
 * composer is on screen (`--toast-reserve`), ends above the toasts instead of running under them.
 */
export function syncToastDock(): void {
    const el = document.getElementById('toast-dock');
    const root = document.documentElement;
    const floating = !!el && getComputedStyle(el).position === 'fixed';
    const shown = floating && el.offsetHeight > 0;
    const noComposer = root.style.getPropertyValue('--toast-floor') === '';
    root.style.setProperty('--toast-dock-h', `${shown ? el.offsetHeight + GAP : 0}px`);
    root.style.setProperty('--toast-reserve', `${shown && noComposer ? Math.round(window.innerHeight - el.getBoundingClientRect().top + GAP) : 0}px`);
    window.dispatchEvent(new Event(TOAST_DOCK_EVENT));
}

/** One place floating toasts live, so on a phone they stack above the composer instead of landing on a control. */
function dock(): HTMLElement {
    let el = document.getElementById('toast-dock');
    if (!el) {
        el = document.createElement('div');
        el.id = 'toast-dock';
        el.className = 'toast-dock';
        document.body.append(el);
        if (typeof ResizeObserver !== 'undefined') new ResizeObserver(syncToastDock).observe(el);
    }
    return el;
}

export function InToastDock({ children }: { children: ReactNode }) {
    return createPortal(children, dock());
}
