// Copyright(C) 2026 Advanced Micro Devices, Inc. All rights reserved.
// SPDX-License-Identifier: MIT

import { useEffect, useSyncExternalStore } from 'react';
import { AppState } from 'react-native';

import { windowControls, type CoveredFrame, type WindowControlsNative, type WindowReport } from '../../modules/gaia-window-controls';

export type { CoveredFrame, WindowControlsNative, WindowReport };

/** Where iPadOS 27.2 draws the window controls, measured from the window's left and the safe area's top. */
const CONTROLS = { x: 21, y: 11, width: 41, height: 22 };
/** What iPadOS 27.2 adds past the controls in the corner inset beside them. */
const CORNER_MARGIN = 4;

/**
 * The covered parts of the window. An iPad that doesn't report them, or hasn't yet, gets the controls' place from its corner insets,
 * else their usual one, below the safe area's top as the page has it: the report's own may be from before it settled.
 */
export function coveredFrames({ frames, corners, expected }: WindowReport, safeTop: number, windowWidth: number): readonly CoveredFrame[] {
    if (frames) return frames;
    if (!corners && !expected) return [];
    const { top, left, right, below } = corners ?? { top: 0, left: 0, right: 0, below: 0 };
    const inset = Math.max(left, right);
    // A narrower inset is only a rounded corner, and those can differ from side to side. One past the middle is no corner.
    if (inset < CONTROLS.width || inset > windowWidth / 2) return [{ ...CONTROLS, y: safeTop + CONTROLS.y }];
    const width = inset - CORNER_MARGIN;
    return [{ x: left >= right ? 0 : windowWidth - width, y: safeTop, width, height: Math.max(below - top, CONTROLS.y + CONTROLS.height) }];
}

const NOTHING: WindowReport = { frames: null, corners: null, expected: false };
let report = NOTHING;
let followed: WindowControlsNative | null = null;
let subscriptions: { remove(): void }[] = [];
const watchers = new Set<() => void>();

function setReport(next: WindowReport): void {
    if (JSON.stringify(report) === JSON.stringify(next)) return;
    report = next;
    watchers.forEach((watcher) => watcher());
}

export function setCoveredFrames(frames: readonly CoveredFrame[]): void {
    setReport({ ...NOTHING, frames: [...frames] });
}

function readAgain(): void {
    if (followed) setReport(followed.report());
}

/** Follows what the phone reports from now on; `null` (no such module) means nothing is covered. */
export function followWindowControls(source: WindowControlsNative | null): void {
    subscriptions.forEach((subscription) => subscription.remove());
    followed = source;
    // Listening comes first, so a report between the two isn't lost.
    subscriptions = source
        ? [
              // iOS sends an event to every module that declares its name, so what it carries is never used.
              source.addListener('onWindowControlsChange', readAgain),
              AppState.addEventListener('change', (state) => {
                  if (state === 'active') readAgain();
              }),
          ]
        : [];
    setReport(source ? source.report() : NOTHING);
}

followWindowControls(windowControls());

function watch(watcher: () => void): () => void {
    watchers.add(watcher);
    return () => watchers.delete(watcher);
}

/** The parts of the window the system covers, in window points from the top left. */
export function useCoveredFrames(safeTop: number, windowWidth: number): readonly CoveredFrame[] {
    // Each header asks as it appears and as its window changes, so one missed event can't leave it under the controls.
    useEffect(readAgain, [safeTop, windowWidth]);
    return coveredFrames(useSyncExternalStore(watch, () => report, () => report), safeTop, windowWidth);
}
