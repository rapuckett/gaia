import { useLayoutEffect, type RefObject } from 'react';

/** Sets --cut-pull on a split name: the blank the browser leaves after the "…", so the tail can close it. */
export function useCutNamePull(root: RefObject<HTMLElement | null>, headSelector: string, name: string): void {
    useLayoutEffect(() => {
        const el = root.current;
        if (!el || typeof ResizeObserver === 'undefined') return undefined;
        const measure = () => {
            const head = el.querySelector<HTMLElement>(headSelector);
            const text = head?.firstChild;
            let pull = 0;
            if (head && text && text.nodeType === Node.TEXT_NODE && head.scrollWidth > head.clientWidth
                && getComputedStyle(head).direction === 'ltr') {
                const len = (text as Text).length;
                const probe = document.createElement('span');
                probe.textContent = '…';
                probe.style.cssText = 'position:absolute;visibility:hidden;white-space:pre';
                head.parentElement?.appendChild(probe);
                const ellipsis = probe.getBoundingClientRect().width;
                probe.remove();
                const range = document.createRange();
                const right = head.getBoundingClientRect().right;
                let lo = 0;
                let hi = len;
                while (lo < hi) {
                    const mid = Math.ceil((lo + hi) / 2);
                    range.setStart(text, 0);
                    range.setEnd(text, mid);
                    if (range.getBoundingClientRect().right + ellipsis <= right + 0.5) lo = mid; else hi = mid - 1;
                }
                range.setStart(text, 0);
                range.setEnd(text, lo);
                pull = Math.max(0, right - range.getBoundingClientRect().right - ellipsis);
            }
            el.style.setProperty('--cut-pull', `${pull.toFixed(1)}px`);
        };
        measure();
        const observer = new ResizeObserver(measure);
        observer.observe(el);
        return () => observer.disconnect();
    }, [root, headSelector, name]);
}
