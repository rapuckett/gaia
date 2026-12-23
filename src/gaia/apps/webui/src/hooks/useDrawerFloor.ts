// Copyright(C) 2026 Advanced Micro Devices, Inc. All rights reserved.
// SPDX-License-Identifier: MIT

import { useCallback, useRef } from 'react';
import { syncToastDock } from '../components/ToastDock';

/** A ref for the sidebar's footer row: publishes how far above the screen's foot it ends, so the toast dock sits over it while the drawer is open. */
export function useDrawerFloor(): (el: HTMLElement | null) => void {
    const stop = useRef<(() => void) | null>(null);
    return useCallback((el) => {
        stop.current?.();
        stop.current = null;
        if (!el) return;
        const root = document.documentElement;
        const place = () => {
            root.style.setProperty('--drawer-floor', `${Math.round(window.innerHeight - el.getBoundingClientRect().top + 8)}px`);
            syncToastDock();
        };
        place();
        window.addEventListener('resize', place);
        const observer = typeof ResizeObserver === 'undefined' ? null : new ResizeObserver(place);
        observer?.observe(el);
        stop.current = () => {
            window.removeEventListener('resize', place);
            observer?.disconnect();
            root.style.removeProperty('--drawer-floor');
        };
    }, []);
}
