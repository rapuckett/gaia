// Copyright(C) 2026 Advanced Micro Devices, Inc. All rights reserved.
// SPDX-License-Identifier: MIT

import type { MessageKey } from '@webui/i18n/registry';

import { groupOfSection } from './groups';
import { SETTINGS_SECTIONS, type SectionId } from './sections';

/** Where a section lives, as the PC writes it: "Abilities › Skills". */
export function sectionPath(section: SectionId, say: (key: MessageKey) => string): string {
    const title = SETTINGS_SECTIONS[section].titleKey;
    const group = groupOfSection(section).label;
    return group === title ? say(title) : `${say(group)} › ${say(title)}`;
}
