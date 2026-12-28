// Copyright(C) 2026 Advanced Micro Devices, Inc. All rights reserved.
// SPDX-License-Identifier: MIT

/** Calls `drawn` once the browser has drawn a frame with what React has just committed; returns how to call it off. A hidden window draws none, so a caller needs its own limit. */
export function onDrawnFrame(drawn: () => void): () => void {
    let frame = requestAnimationFrame(() => {
        // The first callback runs before its own frame is painted.
        frame = requestAnimationFrame(drawn);
    });
    return () => cancelAnimationFrame(frame);
}
