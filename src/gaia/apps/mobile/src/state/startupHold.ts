// Copyright(C) 2026 Advanced Micro Devices, Inc. All rights reserved.
// SPDX-License-Identifier: MIT

import { create } from 'zustand';

/**
 * What the first screen still waits for from a PC that answered: `held` for the parts the PC adds to New chat, `chat` for the
 * list the last chat is reopened from. The setup gate keeps "Starting GAIA…" up meanwhile, within its limit, and says in
 * `up` whether it is. `by`: whose hold `held` is.
 */
export const useStartupHoldStore = create<{ held: boolean; by: object | null; chat: boolean; up: boolean }>(() => ({ held: false, by: null, chat: false, up: true }));

/** Holds for New chat's parts. The returned release ends this hold only, never one begun since. */
export function holdStartup(): (afterMs: number) => void {
    const by = {};
    useStartupHoldStore.setState({ held: true, by });
    return (afterMs) => void setTimeout(() => useStartupHoldStore.setState((s) => (s.by === by ? { held: false, by: null } : s)), afterMs);
}
