// Copyright(C) 2026 Advanced Micro Devices, Inc. All rights reserved.
// SPDX-License-Identifier: MIT

import type { SystemStatus } from '@webui/types';

import { isStarting } from '@/data';

// The warm-up line stays hidden while GAIA is still starting.
export function showWarmUp(status: SystemStatus | null | undefined): boolean {
    return !isStarting(status);
}
