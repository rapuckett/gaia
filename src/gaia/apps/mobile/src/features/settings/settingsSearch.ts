// Copyright(C) 2026 Advanced Micro Devices, Inc. All rights reserved.
// SPDX-License-Identifier: MIT

import { searchSettings, type SearchEntry } from '@webui/components/settings/settingsSearch';
import type { MessageKey, Params } from '@webui/i18n/registry';

import { isMovedSection, type MovedSectionId } from './movedSections';
import { isSectionId, type SectionId } from './sections';

/** The phone's anchor for each PC setting it shows (see `SettingsAnchor`); `{}` opens the section. A setting missing here is left out of the results. */
const ON_PHONE: Partial<Record<MessageKey, { target?: string }>> = {
    'settings.language': { target: 'ui-language' },
    'settings.appearance': {},
    'settings.colors': {},
    'resources.settings': {},
    'settings.setup.runAgain': {},
    'settings.model.inUseTitle': { target: 'model-in-use' },
    'settings.ctx.label': { target: 'ctx-size' },
    'settings.cap.label': { target: 'ctx-cap' },
    'settings.think.label': { target: 'thinking-level' },
    'settings.key.title': { target: 'cloud-key' },
    'settings.spend.title': {},
    'settings.models.manage': {},
    'gpu.settingsTitle': { target: 'gpu-memory' },
    'settings.custom.title': {},
    'features.customize': {},
    'images.settings.model': { target: 'model' },
    'images.settings.size': { target: 'size' },
    'images.settings.steps': { target: 'steps' },
    'setup.job.vision': { target: 'vision' },
    'settings.permissions.fullAccess': {},
    'settings.permissions.startIn': {},
    'settings.permissions.chats': {},
    'settings.skills.link.title': {},
    'settings.messaging.discord': {},
    'settings.memory.remember': { target: 'remember' },
    'settings.memory.dashboard': {},
    'settings.memory.summarize': { target: 'summarize' },
    'settings.memory.embedder.label': { target: 'embedder' },
    'settings.alerts.when': { target: 'alerts' },
    'settings.alerts.sound': { target: 'alerts' },
    'settings.alerts.keepAwakeTitle': { target: 'keep-awake' },
    'readAloud.settings.voice': { target: 'voice' },
    'readAloud.settings.speed': { target: 'speed' },
    'readAloud.settings.auto': { target: 'auto' },
    'settings.privacy.localOnlyTitle': { target: 'local-only' },
    'settings.privacy.whereTitle': {},
    'settings.privacy.reportTitle': { target: 'report' },
    'settings.privacy.undo': { target: 'undo' },
    'settings.privacy.retention': { target: 'retention' },
    'settings.privacy.deleteTitle': {},
    'settings.advanced.status': {},
    'settings.advanced.serverTitle': { target: 'model-server' },
    'settings.advanced.customTitle': { target: 'custom-model' },
    'logs.title': { target: 'logs' },
    'settings.developer.modeTitle': {},
    'settings.developer.coderTitle': {},
    'settings.developer.tierTitle': {},
    'settings.advanced.dynamicTitle': {},
    'settings.advanced.mcp': {},
    'settings.about.copy': {},
    'settings.about.whatsNew': {},
    'settings.about.docs': {},
    'settings.about.report': {},
    'settings.about.license': {},
};

export interface SettingsHit {
    label: MessageKey;
    params?: Params;
    section: SectionId | MovedSectionId;
    /** Set when the hit is a setting, not a section: the section's name is shown beside it. */
    setting: boolean;
    target?: string;
    provider?: string;
}

function toHit(entry: SearchEntry): SettingsHit | null {
    // The PC's Agent section and Run mode setting live in the phone's Model and Run mode sections.
    if (entry.label === 'settings.section.agent') return null;
    if (entry.label === 'runMode.settings.title') return { label: 'settings.section.mode', section: 'mode', setting: false };
    // A PC page of its own (Skills) is a moved section on the phone.
    const section = entry.section === 'agent' ? 'model' : (entry.section ?? entry.page);
    if (!isSectionId(section) && !isMovedSection(section)) return null;
    if (entry.label === `settings.section.${section}`) return { label: entry.label, section, setting: false };
    const phone = ON_PHONE[entry.label];
    if (!phone) return null;
    return { label: entry.label, params: entry.params, section, setting: true, target: phone.target, provider: entry.provider };
}

/** The PC's matcher, keeping only what the phone has: its sections and the settings in `ON_PHONE`. */
export function searchPhoneSettings(query: string, locale: string): SettingsHit[] {
    return searchSettings(query, locale).flatMap((entry) => toHit(entry) ?? []);
}
