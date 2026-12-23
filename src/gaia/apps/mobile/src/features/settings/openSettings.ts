// Copyright(C) 2026 Advanced Micro Devices, Inc. All rights reserved.
// SPDX-License-Identifier: MIT

import { router } from 'expo-router';

import { inSettings } from '@/features/nav/settingsReturn';

import type { SectionId } from './sections';
import { settingsHref, type SettingsHref } from './settingsHref';

/**
 * Opens a settings section, optionally scrolled to a named anchor (see `useSettingsTarget`).
 * `provider` pre-selects a provider tab in the Model pane. `from` is the section the jump came from, which shows "Back to {section}". Pushes, with the list beneath the section, so back pops to the list and then leaves Settings.
 */
export function openSettings(
    section: SectionId,
    target?: string,
    from?: SectionId,
    nav: { push(href: SettingsHref, options?: { withAnchor: boolean }): void } = router,
    provider?: string,
): void {
    const href = settingsHref(section, target, from, provider);
    // Without this mark a section counts as opened from outside, as a deep link is, and offers Close.
    if (inSettings()) href.params.inside = '1';
    nav.push(href, { withAnchor: true });
}
