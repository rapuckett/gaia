// Copyright(C) 2025-2026 Advanced Micro Devices, Inc. All rights reserved.
// SPDX-License-Identifier: MIT

import { useLayoutEffect, useState, type CSSProperties, type ReactNode } from 'react';

/** Holds the notification panel just above the bell and the model name, which grows the footer when it wraps. */
export function NotificationPopover({ children, open = true }: { children: ReactNode; open?: boolean }) {
    const [gap, setGap] = useState<number | null>(null);
    useLayoutEffect(() => {
        if (!open) return;
        const bell = document.querySelector('[data-notification-bell]');
        const footer = bell?.closest('.sb-bottom');
        if (!bell || !footer) return;
        const place = () => {
            const tops = [bell, footer.querySelector('.sb-location')].flatMap((el) => (el ? [el.getBoundingClientRect().top] : []));
            setGap(Math.ceil(window.innerHeight - Math.min(...tops)) + 8);
        };
        place();
        const sized = typeof ResizeObserver === 'undefined' ? null : new ResizeObserver(place);
        sized?.observe(footer);
        // A footer that eases to its new height moves the bell without a final resize; measure again when the ease ends.
        footer.addEventListener('transitionend', place);
        footer.addEventListener('animationend', place);
        window.addEventListener('resize', place);
        return () => {
            sized?.disconnect();
            footer.removeEventListener('transitionend', place);
            footer.removeEventListener('animationend', place);
            window.removeEventListener('resize', place);
        };
    }, [open]);
    return (
        <div className="notification-center-popover" style={gap === null ? undefined : { '--bell-gap': `${gap}px` } as CSSProperties}>
            {children}
        </div>
    );
}
