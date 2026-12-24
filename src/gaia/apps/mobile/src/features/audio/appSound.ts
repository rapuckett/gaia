// Copyright(C) 2026 Advanced Micro Devices, Inc. All rights reserved.
// SPDX-License-Identifier: MIT

/**
 * Whether the app itself is making sound, which the microphone hears too. Everything that plays speech or audio reports
 * here, except voice mode's own replies, which its loop counts sentence by sentence.
 */
const playing = new Set<object>();
let lastEnded = -Infinity;

/** The app starts making sound; call what it returns when that ends. */
export function soundOn(): () => void {
    const sound = {};
    playing.add(sound);
    return () => {
        if (playing.delete(sound)) lastEnded = Date.now();
    };
}

/** Whether the app made sound at any moment since `time`, in ms as `Date.now()`. */
export function soundSince(time: number): boolean {
    return playing.size > 0 || lastEnded >= time;
}
