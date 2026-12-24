// Copyright(C) 2026 Advanced Micro Devices, Inc. All rights reserved.
// SPDX-License-Identifier: MIT

import { createContext, useContext, type ReactNode } from 'react';

const CalmContext = createContext(false);

/** Below this, while `on`, a failure's notice and error state use a neutral color. The icon and what a screen reader says stay. */
export function CalmFailures({ on, children }: { on: boolean; children?: ReactNode }) {
    return <CalmContext.Provider value={on}>{children}</CalmContext.Provider>;
}

export function useCalmFailures(): boolean {
    return useContext(CalmContext);
}
