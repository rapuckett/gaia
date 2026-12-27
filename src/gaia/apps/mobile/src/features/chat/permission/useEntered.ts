// Copyright(C) 2026 Advanced Micro Devices, Inc. All rights reserved.
// SPDX-License-Identifier: MIT

import { useEffect, useState } from 'react';

import { ENTERING_ENABLED } from '@/ui/motion/layoutAnimations';
import { useMotion } from '@/ui/motion/useMotion';

import { afterDrawn } from './afterDrawn';

/** How long the card's own fade in takes on iOS and the web: reanimated's own for `FadeIn`. */
export const CARD_FADE_MS = 300;

/**
 * Whether the approval card has finished fading in: until then what it asks can't be read. By time from its first drawn
 * frame, not by the animation's own word, which may never come.
 */
export function useEntered(): boolean {
    const { reduced, enter } = useMotion();
    // Android fades it in under Reduce Motion too, only faster.
    const [ms] = useState(ENTERING_ENABLED ? (reduced ? 0 : CARD_FADE_MS) : enter('fade').duration);
    const [entered, setEntered] = useState(ms === 0);
    // An effect of the card runs after those of the view that fades it, so the fade has been started by then.
    useEffect(() => (ms ? afterDrawn(ms, () => setEntered(true), () => setEntered(false)) : undefined), [ms]);
    return entered;
}
