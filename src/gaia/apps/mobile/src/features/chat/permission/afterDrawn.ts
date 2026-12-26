// Copyright(C) 2026 Advanced Micro Devices, Inc. All rights reserved.
// SPDX-License-Identifier: MIT

import { afterDrawnFrame } from '@webui/utils/afterDrawn.core';

import { onDrawnFrame } from '@/platform/drawnFrame';

/** Calls `done` once what was just committed has been on the screen for `ms`; see `afterDrawnFrame`. */
export const afterDrawn = (ms: number, done: (due: number) => void) => afterDrawnFrame(onDrawnFrame, () => ms, done);
