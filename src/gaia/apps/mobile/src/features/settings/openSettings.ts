// Copyright(C) 2026 Advanced Micro Devices, Inc. All rights reserved.
// SPDX-License-Identifier: MIT

import { router } from 'expo-router';

import { isMovedSection, MOVED_SECTIONS, type MovedSectionId } from './movedSections';
import type { SectionId } from './sections';
import { settingsHref, type SettingsHref } from './settingsHref';

/**
 * Opens a settings section (a moved one, like Skills, opens its own screen), optionally scrolled to a named anchor (see `useSettingsTarget`).
 * `provider` pre-selects a provider tab in the Model pane. `from` is the section the jump came from, which shows "Back to {section}". Pushes, so back returns to the caller.
 */
export function openSettings(
    section: SectionId | MovedSectionId,
    target?: string,
    from?: SectionId,
    nav: { push(href: SettingsHref | (typeof MOVED_SECTIONS)[MovedSectionId]): void } = router,
    provider?: string,
): void {
    if (isMovedSection(section)) {
        nav.push(MOVED_SECTIONS[section]);
        return;
    }
    nav.push(settingsHref(section, target, from, provider));
}
