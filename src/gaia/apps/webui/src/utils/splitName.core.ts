// Copyright(C) 2026 Advanced Micro Devices, Inc. All rights reserved.
// SPDX-License-Identifier: MIT

/** Where a name splits so its last part (extension, or last folder or file of a path) never gets cut. */
export function splitName(name: string): { head: string; tail: string } | null {
    // Code points, so an emoji at the cut isn't split into two broken halves.
    const chars = Array.from(name);
    let tail: number;
    const sep = Math.max(name.lastIndexOf('/', name.length - 2), name.lastIndexOf('\\', name.length - 2));
    if (sep > 0) {
        // A path keeps its last segment, with the separator before it.
        tail = Math.min(Array.from(name.slice(sep)).length, 24);
    } else {
        const ext = Array.from(/\.[^.\s]{1,10}$/.exec(name)?.[0] ?? '').length;
        tail = Math.max(ext + 4, 8);
    }
    if (chars.length <= tail + 1) return null;
    return { head: chars.slice(0, -tail).join(''), tail: chars.slice(-tail).join('') };
}
