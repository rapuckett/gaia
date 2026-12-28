// Copyright(C) 2026 Advanced Micro Devices, Inc. All rights reserved.
// SPDX-License-Identifier: MIT

import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { fireEvent, render, screen } from '@testing-library/react-native';
import { Platform } from 'react-native';

import { createFakeClient } from '@/api/fake';
import { GaiaClientProvider } from '@/data';
import { ThemeProvider } from '@/ui';

import { groupOfSection } from './groups';
import { openSettings } from './openSettings';
import { sectionPath } from './sectionPath';
import { SettingsListScreen } from './SettingsListScreen';
import { SettingsSectionScreen } from './SettingsSectionScreen';
import { searchPhoneSettings } from './settingsSearch';

jest.mock('react-native-safe-area-context', () => ({
    useSafeAreaInsets: () => ({ top: 0, bottom: 0, left: 0, right: 0 }),
    useSafeAreaFrame: () => ({ x: 0, y: 0, width: 390, height: 844 }),
    SafeAreaProvider: ({ children }: { children: unknown }) => children,
}));
jest.mock('expo-constants', () => ({ __esModule: true, default: { expoConfig: { version: 'test' } } }));

const mockPush = jest.fn();
const mockDismissTo = jest.fn();
let mockParams: Record<string, string> = {};
jest.mock('expo-router', () => ({
    useIsFocused: () => true,
    useRouter: () => ({ replace: jest.fn(), back: jest.fn(), push: mockPush, canGoBack: () => true, dismissTo: mockDismissTo }),
    useLocalSearchParams: () => mockParams,
    router: { push: (...args: unknown[]) => mockPush(...args) },
}));

const describeNative = Platform.OS === 'web' ? describe.skip : describe;
const wrap = (node: React.ReactNode) => (
    <QueryClientProvider client={new QueryClient({ defaultOptions: { queries: { retry: false, gcTime: Infinity } } })}>
        <GaiaClientProvider client={createFakeClient({})}>
            <ThemeProvider>{node}</ThemeProvider>
        </GaiaClientProvider>
    </QueryClientProvider>
);

beforeEach(() => {
    mockPush.mockClear();
    mockDismissTo.mockClear();
});

describe('Skills in Settings › Abilities', () => {
    it('is a section of the Abilities group, written as its path', () => {
        expect(groupOfSection('skills').id).toBe('abilities');
        expect(sectionPath('skills', (key) => ({ 'settings.group.abilities': 'Abilities', 'settings.section.skills': 'Skills' })[key as string] ?? key)).toBe('Abilities › Skills');
    });

    it('openSettings("skills") opens the Settings pane', () => {
        const nav = { push: jest.fn() };
        openSettings('skills', undefined, undefined, nav);
        expect(nav.push).toHaveBeenCalledWith({ pathname: '/settings/[section]', params: { section: 'skills' } }, { withAnchor: true });
    });

    it('settings search finds Skills, by section and by its link setting', () => {
        const hits = searchPhoneSettings('skills', 'en');
        expect(hits.some((h) => h.section === 'skills' && !h.setting)).toBe(true);
        expect(hits.some((h) => h.section === 'skills' && h.label === 'settings.skills.link.title')).toBe(true);
    });
});

describeNative('Skills deep link', () => {
    it('lands on the Skills pane, and Back returns to the Settings list holding Abilities', async () => {
        mockParams = { section: 'skills' };
        await render(wrap(<SettingsSectionScreen />));
        expect(await screen.findByText('Skills')).toBeTruthy();
        fireEvent.press(screen.getByLabelText('Back'));
        expect(mockDismissTo).toHaveBeenCalledWith('/settings');
    });

    it('a Skills search hit opens the pane, listed under Abilities', async () => {
        await render(wrap(<SettingsListScreen />));
        expect(screen.getByTestId('settings-section-skills')).toBeTruthy();
        fireEvent.changeText(screen.getByTestId('settings-search'), 'skills');
        fireEvent.press(await screen.findByTestId('settings-hit-settings.section.skills'));
        expect(mockPush).toHaveBeenCalledWith({ pathname: '/settings/[section]', params: { section: 'skills' } }, { withAnchor: true });
    });
});
