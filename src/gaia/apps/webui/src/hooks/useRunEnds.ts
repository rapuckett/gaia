// Copyright(C) 2026 Advanced Micro Devices, Inc. All rights reserved.
// SPDX-License-Identifier: MIT

import { useCallback, useEffect, useState, type RefObject } from 'react';
import { approvalCardHidden, enteringAnimations, unseenRunEnds } from '../utils/approvalCover';

/**
 * Follows which short commands and scripts on an approval card still have their last line to be seen: their
 * `data-run-ends`, joined by spaces, and in `above` those to scroll up to. Looks at each scroll, resize and render; `look` is for a change none of those tells of.
 */
export function useRunEnds(cardRef: RefObject<HTMLElement | null>): { waiting: string; above: string; look: () => void } {
    const [waiting, setWaiting] = useState('');
    const [above, setAbove] = useState('');
    const look = useCallback(() => {
        const card = cardRef.current;
        if (!card) return;
        if (card.querySelector('[data-run-ends]:not([data-end-seen])') && (enteringAnimations(card).length || approvalCardHidden(card))) return;
        const unseen = unseenRunEnds(card);
        const named = (runs: HTMLElement[]) => runs.map((run) => run.dataset.runEnds).join(' ');
        setWaiting(named(unseen));
        setAbove(named(unseen.filter((run) => run.hasAttribute('data-end-up'))));
    }, [cardRef]);
    useEffect(() => {
        const entering = enteringAnimations(cardRef.current);
        if (!entering.length) {
            look();
            return;
        }
        let live = true;
        void Promise.allSettled(entering.map((a) => a.finished)).then(() => { if (live) look(); });
        return () => { live = false; };
    });
    useEffect(() => {
        const card = cardRef.current;
        if (!card) return;
        card.addEventListener('scroll', look, { capture: true, passive: true });
        window.addEventListener('resize', look);
        const sized = typeof ResizeObserver === 'undefined' ? null : new ResizeObserver(look);
        for (const el of [card, card.querySelector('.perm-card-head'), card.querySelector('.perm-card-text')]) if (el) sized?.observe(el);
        return () => {
            card.removeEventListener('scroll', look, { capture: true });
            window.removeEventListener('resize', look);
            sized?.disconnect();
        };
    }, [cardRef, look]);
    return { waiting, above, look };
}
