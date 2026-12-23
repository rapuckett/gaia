// Copyright(C) 2026 Advanced Micro Devices, Inc. All rights reserved.
// SPDX-License-Identifier: MIT

/** True for the newest message while a reply runs: the one that reply answers, saved or not. */
export function answersRunningReply(busy: boolean, isLast: boolean): boolean {
    return busy && isLast;
}
