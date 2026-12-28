// Copyright(C) 2026 Advanced Micro Devices, Inc. All rights reserved.
// SPDX-License-Identifier: MIT

import { scheduleOnRN, scheduleOnUI } from 'react-native-worklets';

/**
 * Calls `drawn` once the screen has drawn a frame with what React has just committed; returns how to call it off.
 * React hands its views to the UI thread as its task ends, so the next task asks that thread. Its next frame may lay
 * them out only after its callbacks ran, so the one after that is told. A layout event or a frame of this thread says
 * nothing about what is on the screen. May never call back (no frames are drawn in the background), so a caller needs
 * its own limit.
 */
export function onDrawnFrame(drawn: () => void): () => void {
    let live = true;
    const tell = () => {
        if (live) drawn();
    };
    const frame = requestAnimationFrame(() =>
        scheduleOnUI(() => {
            'worklet';
            requestAnimationFrame(() => requestAnimationFrame(() => scheduleOnRN(tell)));
        }),
    );
    return () => {
        live = false;
        cancelAnimationFrame(frame);
    };
}
