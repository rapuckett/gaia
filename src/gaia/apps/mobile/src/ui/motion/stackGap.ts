// Copyright(C) 2026 Advanced Micro Devices, Inc. All rights reserved.
// SPDX-License-Identifier: MIT

import { createContext } from 'react';

/** The column gap a height `Presence` sits in, which it cancels while it has no height. */
export const StackGapContext = createContext(0);

/** True for a component a `Stack` should tell its gap to: `Presence`, or a wrapper with a `Presence` as its root. */
export function takesStackGap(type: unknown): boolean {
    return typeof type === 'function' && 'takesStackGap' in type;
}
