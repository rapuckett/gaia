// Copyright(C) 2026 Advanced Micro Devices, Inc. All rights reserved.
// SPDX-License-Identifier: MIT

import { useSyncExternalStore } from 'react';

import { windowControls, type CoveredFrame, type WindowControlsNative, type WindowReport } from '../../modules/gaia-window-controls';

export type { CoveredFrame, WindowControlsNative, WindowReport };

/** Where iPadOS 27.2 draws the window controls, measured from the window's left and the safe area's top. */
const CONTROLS = { x: 21, y: 11, width: 41, height: 22 };
/** What iPadOS 27.2 adds past the controls in the corner inset beside them. */
const CORNER_MARGIN = 4;

/** The covered parts of the window. An iPad that doesn't report them gets the controls' place from its corner insets, else their usual one. */
export function coveredFrames({ frames, corners }: WindowReport): readonly CoveredFrame[] {
    if (frames) return frames;
    if (!corners) return [];
    const { top, left, right, below, windowWidth } = corners;
    const inset = Math.max(left, right);
    // A narrower inset is only a rounded corner, and those can differ from side to side.
    if (inset < CONTROLS.width) return [{ ...CONTROLS, y: top + CONTROLS.y }];
    const width = inset - CORNER_MARGIN;
    return [{ x: left >= right ? 0 : windowWidth - width, y: top, width, height: Math.max(below - top, CONTROLS.y + CONTROLS.height) }];
}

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
    subscription = source?.addListener('onChange', (event) => setCoveredFrames(coveredFrames(event))) ?? null;
    setCoveredFrames(source ? coveredFrames(source.report()) : []);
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
