// Copyright(C) 2026 Advanced Micro Devices, Inc. All rights reserved.
// SPDX-License-Identifier: MIT

import { groupOf, SETTINGS_GROUPS } from '@webui/components/settings/settingsGroups';
import type { SettingsSection } from '@webui/stores/chatStore';

import { translator } from '@/i18n/useT';

import { groupOfSection, PHONE_SETTINGS_GROUPS } from './groups';
import Placeholder from './panes/Placeholder';
import { SECTION_ORDER, SETTINGS_SECTIONS, type SectionId } from './sections';

jest.mock('expo-constants', () => ({ __esModule: true, default: { expoConfig: { version: 'test' } } }));

describe('SETTINGS_SECTIONS', () => {
    it('wires a real pane for every section', () => {
        const stubs = Object.entries(SETTINGS_SECTIONS).filter(([, s]) => s.pane === Placeholder);
        expect(stubs.map(([id]) => id)).toEqual([]);
    });
});

describe('the Voice section name', () => {
    it('is the phone-only Voice label, not the PC Read aloud', () => {
        expect(SETTINGS_SECTIONS.voice.titleKey).toBe('mobileApp.settings.section.voice');
        expect(translator('en')('mobileApp.settings.section.voice')).toBe('Voice');
    });
});

describe('the phone list follows the PC\'s Settings groups', () => {
    it('shows the eight groups in the PC\'s order and names, with every section in one', () => {
        expect(PHONE_SETTINGS_GROUPS.map((g) => [g.id, g.label])).toEqual(SETTINGS_GROUPS.map((g) => [g.id, g.label]));
        expect(SECTION_ORDER.slice().sort()).toEqual(Object.keys(SETTINGS_SECTIONS).sort());
        expect(new Set(SECTION_ORDER).size).toBe(SECTION_ORDER.length);
    });

    it('puts each section in the group the PC puts it in', () => {
        // The PC folds Run mode into its Model page and has no phone-only page of its own to compare.
        const pc = (id: SectionId) => (id === 'mode' ? 'model' : id);
        for (const id of SECTION_ORDER) expect([id, groupOfSection(id).id]).toEqual([id, groupOf(pc(id) as SettingsSection).id]);
    });
});
