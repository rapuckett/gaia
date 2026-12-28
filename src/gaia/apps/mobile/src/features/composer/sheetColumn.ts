// Copyright(C) 2026 Advanced Micro Devices, Inc. All rights reserved.
// SPDX-License-Identifier: MIT

import { useWindowDimensions } from 'react-native';

import { useTheme } from '@/ui';
import { ICON_MAX_FONT_SCALE } from '@/ui/controls/Icon';

/** The model sheet's mark column: a row's words start past a scaled 16 pt icon and the row's gap. */
export function useColumnIndent(): number {
    const { fontScale } = useWindowDimensions();
    return 16 * Math.min(Math.max(fontScale, 1), ICON_MAX_FONT_SCALE) + useTheme().space.md;
}
