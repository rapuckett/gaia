// Copyright(C) 2026 Advanced Micro Devices, Inc. All rights reserved.
// SPDX-License-Identifier: MIT

import type { SectionId } from './sections';

// The current section outlives the screen, so the list comes back on it as the PC's dialog does.
let current: SectionId | null = null;

export const lastSection = () => current;

/** Marks the section opened, by a link too, so the list is back on it when Back arrives; null forgets it. */
export function rememberSection(id: SectionId | null): void {
    current = id;
}
