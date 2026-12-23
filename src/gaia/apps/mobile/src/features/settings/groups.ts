// Copyright(C) 2026 Advanced Micro Devices, Inc. All rights reserved.
// SPDX-License-Identifier: MIT

import type { SettingsGroupId } from '@webui/components/settings/settingsGroups';
import type { MessageKey } from '@webui/i18n/registry';

import type { SectionId } from './sections';

export interface PhoneSettingsGroup {
    id: SettingsGroupId;
    label: MessageKey;
    sections: SectionId[];
}

/** The PC's eight groups, in its order and under its names; the phone's own sections sit where the PC's Settings › X paths put them. */
export const PHONE_SETTINGS_GROUPS: PhoneSettingsGroup[] = [
    { id: 'general', label: 'settings.section.general', sections: ['general', 'about'] },
    { id: 'models', label: 'settings.group.models', sections: ['model', 'mode', 'images', 'voice', 'setup'] },
    { id: 'abilities', label: 'settings.group.abilities', sections: ['features', 'skills', 'automations'] },
    { id: 'connectors', label: 'settings.section.connectors', sections: ['connectors', 'messaging'] },
    { id: 'memory', label: 'settings.section.memory', sections: ['memory'] },
    { id: 'notifications', label: 'settings.section.notifications', sections: ['notifications'] },
    { id: 'safety', label: 'settings.group.safety', sections: ['permissions', 'privacy'] },
    { id: 'advanced', label: 'settings.section.advanced', sections: ['advanced', 'developer'] },
];

export function groupOfSection(section: SectionId): PhoneSettingsGroup {
    const group = PHONE_SETTINGS_GROUPS.find((g) => g.sections.includes(section));
    if (!group) throw new Error(`Settings section "${section}" has no group: add it in groups.ts`);
    return group;
}
