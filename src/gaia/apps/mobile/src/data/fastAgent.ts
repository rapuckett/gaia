// Copyright(C) 2026 Advanced Micro Devices, Inc. All rights reserved.
// SPDX-License-Identifier: MIT

import { useSettings } from './privacy';

/** True when the PC runs the Fast and light agent (gaiacpp); false while unknown. */
export function useIsFastAgent(): boolean {
    return useSettings().data?.flagship_agent === 'gaiacpp';
}
