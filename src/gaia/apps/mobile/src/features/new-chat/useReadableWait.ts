// Copyright(C) 2026 Advanced Micro Devices, Inc. All rights reserved.
// SPDX-License-Identifier: MIT

import { useEffect, useRef, useState } from 'react';

/** A wait shorter than this is over before a line about it could be read. */
export const WAIT_SHOWN_AFTER_MS = 1_000;
/** Once there, the line stays long enough to read. */
export const WAIT_SHOWN_FOR_MS = 1_500;

/** The line about a wait, or null while there is nothing worth reading: it comes late, and then stays a moment. */
export function useReadableWait(line: string | null): string | null {
    const waiting = line !== null;
    const [last, setLast] = useState(line);
    if (line !== null && line !== last) setLast(line);
    const [shown, setShown] = useState(false);
    const since = useRef(0);
    useEffect(() => {
        if (waiting === shown) return undefined;
        const timer = setTimeout(
            () => {
                since.current = Date.now();
                setShown(waiting);
            },
            waiting ? WAIT_SHOWN_AFTER_MS : Math.max(0, since.current + WAIT_SHOWN_FOR_MS - Date.now()),
        );
        return () => clearTimeout(timer);
    }, [waiting, shown]);
    return shown ? last : null;
}
