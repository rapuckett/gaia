// Copyright(C) 2026 Advanced Micro Devices, Inc. All rights reserved.
// SPDX-License-Identifier: MIT

/** Sections the PC's settings have that the phone keeps in the side menu instead; an old link to one opens that screen. */
export const MOVED_SECTIONS = { skills: '/skills' } as const;

export type MovedSectionId = keyof typeof MOVED_SECTIONS;

export function isMovedSection(value: unknown): value is MovedSectionId {
    return typeof value === 'string' && Object.prototype.hasOwnProperty.call(MOVED_SECTIONS, value);
}
