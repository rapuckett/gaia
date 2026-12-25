// Copyright(C) 2026 Advanced Micro Devices, Inc. All rights reserved.
// SPDX-License-Identifier: MIT

import { useSyncExternalStore } from 'react';

import { windowControls, type CoveredFrame, type WindowControlsNative } from '../../modules/gaia-window-controls';

export type { CoveredFrame, WindowControlsNative };

let frames: readonly CoveredFrame[] = [];
let subscription: { remove(): void } | null = null;
const watchers = new Set<() => void>();

const same = (a: readonly CoveredFrame[], b: readonly CoveredFrame[]) =>
    a.length === b.length && a.every((f, i) => f.x === b[i]!.x && f.y === b[i]!.y && f.width === b[i]!.width && f.height === b[i]!.height);

export function setCoveredFrames(next: readonly CoveredFrame[]): void {
    if (same(frames, next)) return;
    frames = next;
    watchers.forEach((watcher) => watcher());
}

/** Follows what the phone reports from now on; `null` (no such module) means nothing is covered. */
export function followWindowControls(source: WindowControlsNative | null): void {
    subscription?.remove();
    // Listening comes first, so a report between the two isn't lost.
    subscription = source?.addListener('onChange', (event) => setCoveredFrames(event.frames)) ?? null;
    setCoveredFrames(source?.frames() ?? []);
}

followWindowControls(windowControls());

function watch(watcher: () => void): () => void {
    watchers.add(watcher);
    return () => watchers.delete(watcher);
}

/** The parts of the window the system covers, in window points from the top left. */
export function useCoveredFrames(): readonly CoveredFrame[] {
    return useSyncExternalStore(watch, () => frames, () => frames);
}
