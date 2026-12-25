// Copyright(C) 2026 Advanced Micro Devices, Inc. All rights reserved.
// SPDX-License-Identifier: MIT

import { useCallback, useEffect, useRef, useState } from 'react';
import { Presence } from './motion';

/** How long a reason stays before it fades out. */
export const TAP_REASON_MS = 4000;

let clearActive: (() => void) | null = null;

export interface TapReasonState {
    /** The reason now showing, with the key of the control it answers; null when none. */
    reason: { key: string; message: string } | null;
    /** Say why a tap did nothing. Replaces any other reason on screen, then fades out by itself. */
    show: (message: string, key?: string) => void;
}

/** A short reason for a tap that can't act: one at a time, gone after about 4 s. */
export function useTapReason(): TapReasonState {
    const [reason, setReason] = useState<TapReasonState['reason']>(null);
    const timer = useRef<ReturnType<typeof setTimeout> | null>(null);
    const clear = useCallback(() => {
        if (timer.current) clearTimeout(timer.current);
        timer.current = null;
        setReason(null);
    }, []);
    const show = useCallback((message: string, key = '') => {
        if (clearActive && clearActive !== clear) clearActive();
        clearActive = clear;
        if (timer.current) clearTimeout(timer.current);
        setReason({ key, message });
        timer.current = setTimeout(clear, TAP_REASON_MS);
    }, [clear]);
    useEffect(() => () => {
        if (timer.current) clearTimeout(timer.current);
        if (clearActive === clear) clearActive = null;
    }, [clear]);
    return { reason, show };
}

/** The reason line under a control: a polite live region that stays mounted so the text is announced, fading in and out. It has no status role of its own, so an idle one is not an empty status on the page. */
export function TapReason({ message, id, className = 'tap-reason', wrapClassName }: { message: string | null; id?: string; className?: string; wrapClassName?: string }) {
    return (
        <div aria-live="polite" id={id} className={wrapClassName}>
            <Presence show={!!message} kind="height">
                {message ? <p className={className}>{message}</p> : null}
            </Presence>
        </div>
    );
}
