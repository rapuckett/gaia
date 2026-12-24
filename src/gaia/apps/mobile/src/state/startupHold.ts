// Copyright(C) 2026 Advanced Micro Devices, Inc. All rights reserved.
// SPDX-License-Identifier: MIT

import { create } from 'zustand';

/** True while the first screen waits for the last parts a PC that answered adds to it; the setup gate keeps "Starting GAIA…" up meanwhile, within its limit. */
export const useStartupHoldStore = create<{ held: boolean }>(() => ({ held: false }));
