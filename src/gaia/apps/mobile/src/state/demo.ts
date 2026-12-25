// Copyright(C) 2026 Advanced Micro Devices, Inc. All rights reserved.
// SPDX-License-Identifier: MIT

import { create } from 'zustand';

/** `entering` and `leaving` show no app, so nothing on screen can write while state is cleared. */
export type DemoPhase = 'off' | 'entering' | 'on' | 'leaving';

interface DemoState {
    phase: DemoPhase;
    /** The demo was left to pair a PC, so pairing opens on its steps, not the welcome. */
    pairNext: boolean;
    /** The last try to start it failed; the pairing screen says so. */
    failed: boolean;
    /** Something was added, changed or removed since it began, so leaving asks first. */
    changed: boolean;
    /** This launch's explanation at the top of a chat was closed or never needed. */
    introSeen: boolean;
}

/** The demo: the app on sample data, with no PC. In memory only, so quitting ends it. */
export const useDemoStore = create<DemoState>(() => ({ phase: 'off', pairNext: false, failed: false, changed: false, introSeen: false }));

export const useInDemo = (): boolean => useDemoStore((s) => s.phase === 'on');

export const inDemo = (): boolean => useDemoStore.getState().phase !== 'off';

export function beginDemo(): void {
    if (useDemoStore.getState().phase === 'off') useDemoStore.setState({ phase: 'entering', pairNext: false, failed: false, changed: false });
}

/** Does nothing unless the demo is running, so a second tap can't restart the clean-up. */
export function endDemo(pairNext: boolean): void {
    if (useDemoStore.getState().phase === 'on') useDemoStore.setState({ phase: 'leaving', pairNext });
}
