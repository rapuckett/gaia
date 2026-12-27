// Copyright(C) 2026 Advanced Micro Devices, Inc. All rights reserved.
// SPDX-License-Identifier: MIT

import { afterDrawnFrame } from '@webui/utils/afterDrawn.core';

import { onDrawnFrame } from '@/platform/drawnFrame';

/**
 * Calls `done` once what was just committed has been on the screen for `ms`, and `undone` when that turns out not to be
 * so; see `afterDrawnFrame`. Returns how to call it off.
 */
export const afterDrawn = (ms: number, done: (due: number) => void, undone: () => void) => afterDrawnFrame(onDrawnFrame, { ms: () => ms, done, undone });
