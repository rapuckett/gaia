// Copyright(C) 2026 Advanced Micro Devices, Inc. All rights reserved.
// SPDX-License-Identifier: MIT

/**
 * How large a formula from an answer may be before it shows as its source
 * instead of being drawn. Shared by the web UI and the phone, so both draw the
 * same formulas. Both are far past any real formula.
 */

/** Characters of TeX. */
export const MAX_TEX_LENGTH = 4000;

/** Groups open at once: braces, `\left` and `\begin`. */
export const MAX_NESTING = 32;
