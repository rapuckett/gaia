// Copyright(C) 2026 Advanced Micro Devices, Inc. All rights reserved.
// SPDX-License-Identifier: MIT

import { SETTINGS_SECTIONS } from './sections';
import { searchPhoneSettings } from './settingsSearch';

const find = (query: string) => searchPhoneSettings(query, 'en');

describe('SET-NAV-07 searching settings on the phone', () => {
    it('"dark mode" finds Appearance in General', () => {
        const [first] = find('dark mode');
        expect(first).toMatchObject({ label: 'settings.appearance', section: 'general', setting: true });
    });

    it('"vram" finds GPU memory, with the phone anchor and the local provider tab', () => {
        const hit = find('vram').find((h) => h.label === 'gpu.settingsTitle');
        expect(hit).toMatchObject({ section: 'model', target: 'gpu-memory', provider: 'local' });
    });

    it('a typo still finds Language, with its anchor', () => {
        const [first] = find('langauge');
        expect(first).toMatchObject({ label: 'settings.language', section: 'general', target: 'ui-language' });
    });

    it('a section name finds the section itself', () => {
        expect(find('privacy')[0]).toMatchObject({ label: 'settings.section.privacy', section: 'privacy', setting: false });
    });

    it('no result is dead: every section is one the phone has, and no PC-only desktop setting is listed', () => {
        for (const q of ['tray', 'start on login', 'shortcuts', 'update', 'devices', 'flash', 'language', 'model']) {
            for (const hit of find(q)) {
                expect(Object.keys(SETTINGS_SECTIONS)).toContain(hit.section);
                expect(['settings.desktop.keepRunning', 'settings.shortcuts', 'update.settings.title', 'settings.alerts.flash', 'settings.section.devices']).not.toContain(hit.label);
            }
        }
    });

    it('"local" and "cloud" find Run mode, where Local or Cloud is chosen', () => {
        for (const q of ['local', 'cloud', 'run mode']) {
            expect(find(q).some((h) => h.section === 'mode')).toBe(true);
        }
    });

    it('an empty query finds nothing, leaving the normal list', () => {
        expect(find('')).toEqual([]);
        expect(find('   ')).toEqual([]);
    });
});
