// Copyright(C) 2026 Advanced Micro Devices, Inc. All rights reserved.
// SPDX-License-Identifier: MIT

import { create } from 'zustand';

/**
 * What the first screen still waits for from a PC that answered: `held` for the parts the PC adds to New chat, `chat` for the
 * list the last chat is reopened from. The setup gate keeps "Starting GAIA…" up meanwhile, within its limit, and says in
 * `up` whether it is.
 */
export const useStartupHoldStore = create<{ held: boolean; chat: boolean; up: boolean }>(() => ({ held: false, chat: false, up: true }));
