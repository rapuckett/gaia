// Copyright(C) 2026 Advanced Micro Devices, Inc. All rights reserved.
// SPDX-License-Identifier: MIT

import { useTheme } from '@/ui';

/** The model sheet's mark column: a row's words start past a 16 pt icon and the row's gap. */
export function useColumnIndent(): number {
    return 16 + useTheme().space.md;
}
