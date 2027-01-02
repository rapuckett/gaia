// Copyright(C) 2026 Advanced Micro Devices, Inc. All rights reserved.
// SPDX-License-Identifier: MIT

import { useEffect, useRef, useState } from 'react';

/** The text rests twice as long as it last took to draw, so taps and the stream get most of the time; past this, as long as it took. */
const LONG_REST_MS = 1000;
/** No rest is longer, whatever the clock says: it may jump while the text is drawn. */
export const MAX_REST_MS = 3000;

/** While streaming, the text lags by at most `intervalMs`, so a fast stream parses a few times a second; text that is slow to draw is drawn less often. */
export function useThrottledText(text: string, streaming: boolean, intervalMs: number): string {
    const [shown, setShown] = useState(text);
    const latest = useRef(text);
    const timer = useRef<ReturnType<typeof setTimeout> | null>(null);
    const drawFrom = useRef<number | null>(null);
    const nextAt = useRef(0);
    // Runs once `shown` is on screen.
    useEffect(() => {
        if (drawFrom.current === null) return;
        const now = Date.now();
        const took = Math.max(0, now - drawFrom.current);
        nextAt.current = now + Math.max(intervalMs - took, took, Math.min(took * 2, LONG_REST_MS));
    }, [shown, intervalMs]);
    useEffect(() => {
        latest.current = text;
        // Never put off by newer text: on a busy phone a restarted timer may not get its turn until the stream ends.
        if (!streaming || timer.current !== null) return;
        const wait = Math.min(MAX_REST_MS, Math.max(0, nextAt.current - Date.now()));
        timer.current = setTimeout(() => {
            timer.current = null;
            drawFrom.current = Date.now();
            nextAt.current = drawFrom.current + intervalMs;
            setShown(latest.current);
        }, wait);
    }, [text, streaming, intervalMs]);
    useEffect(
        () => () => {
            if (timer.current !== null) clearTimeout(timer.current);
            timer.current = null;
        },
        [streaming],
    );
    return streaming ? shown : text;
}
