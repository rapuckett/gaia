// Copyright(C) 2026 Advanced Micro Devices, Inc. All rights reserved.
// SPDX-License-Identifier: MIT

import type { ComponentType } from 'react';

import type { MessageKey } from '@webui/i18n/registry';

import type { LucideIcon } from '@/ui/icons';
import { Bell, Brain, Clock, Cloud, Code, Cpu, Feather, Image, Info, ListChecks, Lock, MessageSquare, Plug, ShieldQuestion, SlidersHorizontal, Sparkles, Volume2, Wrench } from '@/ui/icons';

import { PHONE_SETTINGS_GROUPS } from './groups';
import About from './panes/About';
import Advanced from './panes/Advanced';
import Automations from './panes/Automations';
import Connectors from './panes/Connectors';
import Developer from './panes/Developer';
import General from './panes/General';
import Features from './panes/Features';
import Images from './panes/Images';
import Memory from './panes/Memory';
import Messaging from './panes/Messaging';
import Model from './panes/Model';
import Notifications from './panes/Notifications';
import Permissions from './panes/Permissions';
import Privacy from './panes/Privacy';
import RunMode from './panes/RunMode';
import Setup from './panes/Setup';
import Skills from './panes/Skills';
import Voice from './panes/Voice';

/** The phone's settings sections; `voice` is the phone's Voice: dictation, voice mode and read aloud. */
export type SectionId =
    | 'general'
    | 'setup'
    | 'mode'
    | 'model'
    | 'features'
    | 'images'
    | 'permissions'
    | 'connectors'
    | 'messaging'
    | 'automations'
    | 'memory'
    | 'notifications'
    | 'skills'
    | 'voice'
    | 'privacy'
    | 'advanced'
    | 'developer'
    | 'about';

export interface SettingsSectionEntry {
    titleKey: MessageKey;
    icon: LucideIcon;
    /** The one place a pane is wired: a set-* task swaps in its pane's import. */
    pane: ComponentType<{ provider?: string }>;
    /** Kept on the phone (appearance, alerts, the app's version): it works with no PC paired. */
    local?: true;
}

export const SETTINGS_SECTIONS: Record<SectionId, SettingsSectionEntry> = {
    general: { titleKey: 'settings.section.general', icon: SlidersHorizontal, pane: General, local: true },
    setup: { titleKey: 'settings.section.setup', icon: ListChecks, pane: Setup },
    mode: { titleKey: 'settings.section.mode', icon: Cloud, pane: RunMode },
    model: { titleKey: 'settings.section.model', icon: Cpu, pane: Model },
    features: { titleKey: 'settings.section.features', icon: Feather, pane: Features },
    images: { titleKey: 'settings.section.images', icon: Image, pane: Images },
    permissions: { titleKey: 'settings.section.permissions', icon: ShieldQuestion, pane: Permissions },
    connectors: { titleKey: 'settings.section.connectors', icon: Plug, pane: Connectors },
    messaging: { titleKey: 'settings.section.messaging', icon: MessageSquare, pane: Messaging },
    automations: { titleKey: 'settings.section.automations', icon: Clock, pane: Automations },
    memory: { titleKey: 'settings.section.memory', icon: Brain, pane: Memory },
    notifications: { titleKey: 'settings.section.notifications', icon: Bell, pane: Notifications, local: true },
    skills: { titleKey: 'settings.section.skills', icon: Sparkles, pane: Skills },
    voice: { titleKey: 'mobileApp.settings.section.voice', icon: Volume2, pane: Voice },
    privacy: { titleKey: 'settings.section.privacy', icon: Lock, pane: Privacy },
    advanced: { titleKey: 'settings.section.advanced', icon: Wrench, pane: Advanced },
    developer: { titleKey: 'settings.section.developer', icon: Code, pane: Developer },
    about: { titleKey: 'settings.section.about', icon: Info, pane: About, local: true },
};

/** The list's order: the PC's group order, then each group's sections. */
export const SECTION_ORDER: SectionId[] = PHONE_SETTINGS_GROUPS.flatMap((g) => g.sections);

export function isSectionId(value: unknown): value is SectionId {
    return typeof value === 'string' && Object.prototype.hasOwnProperty.call(SETTINGS_SECTIONS, value);
}
