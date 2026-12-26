// Copyright(C) 2026 Advanced Micro Devices, Inc. All rights reserved.
// SPDX-License-Identifier: MIT

import { createContext, useContext, type ComponentRef } from 'react';
import type { View } from 'react-native';

/** What a sheet's content can scroll into view, by measuring a child. */
export interface SheetScrollHandle {
    /** Brings the child's top edge to the top of the sheet's body. */
    scrollTo(target: ComponentRef<typeof View> | null): void;
    /** Scrolls only as far as it takes to show a child that ends below the body; one already showing stays put. */
    reveal(target: ComponentRef<typeof View> | null): void;
}

export const SheetScrollContext = createContext<SheetScrollHandle | null>(null);

/** The scroll handle of the sheet this content is shown in; null outside a sheet. */
export function useSheetScroll(): SheetScrollHandle | null {
    return useContext(SheetScrollContext);
}

/** Where to scroll so that content from `top` to `bottom` shows, or null when it already does. One taller than the body keeps its top. */
export function revealOffset(top: number, bottom: number, offset: number, view: number): number | null {
    return view > 0 && bottom > offset + view ? Math.max(offset, Math.min(top, bottom - view)) : null;
}
