// Copyright(C) 2026 Advanced Micro Devices, Inc. All rights reserved.
// SPDX-License-Identifier: MIT

import { pcOf, useConnectionStore } from './connection';
import { useDemoStore, useInDemo } from './demo';

const DEMO = 'demo';

/** Whose chats the app shows now: a PC's, the demo's, or no one's. */
export const currentOwner = (): string | null => (useDemoStore.getState().phase === 'on' ? DEMO : pcOf(useConnectionStore.getState().connection));

export function useOwner(): string | null {
    const demo = useInDemo();
    const pc = useConnectionStore((s) => pcOf(s.connection));
    return demo ? DEMO : pc;
}
