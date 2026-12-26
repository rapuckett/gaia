// Copyright(C) 2026 Advanced Micro Devices, Inc. All rights reserved.
// SPDX-License-Identifier: MIT

import { useEffect, type RefObject } from 'react';

/** Keeps the *selector* child of *ref*, a row that runs sideways, in view while *key* names it. */
export function useRevealInRow(ref: RefObject<HTMLElement | null>, selector: string, key: unknown, present: boolean): void {
    useEffect(() => {
        const row = ref.current;
        if (!present || !row) return;
        const reveal = () => row.querySelector<HTMLElement>(selector)?.scrollIntoView?.({ block: 'nearest', inline: 'nearest' });
        reveal();
        // Tabs settle after fonts load and the pane takes its width; keep the open one in view through that.
        if (typeof ResizeObserver === 'undefined') return;
        const observer = new ResizeObserver(reveal);
        observer.observe(row);
        for (const child of Array.from(row.children)) observer.observe(child);
        return () => observer.disconnect();
    }, [ref, selector, key, present]);
}
