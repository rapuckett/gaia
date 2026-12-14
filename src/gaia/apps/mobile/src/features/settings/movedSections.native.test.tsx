// Copyright(C) 2026 Advanced Micro Devices, Inc. All rights reserved.
// SPDX-License-Identifier: MIT

import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { fireEvent, render, screen } from '@testing-library/react-native';
import { Platform } from 'react-native';

import { createFakeClient } from '@/api/fake';
import { GaiaClientProvider } from '@/data';
import { ThemeProvider } from '@/ui';

import { openSettings } from './openSettings';
import { SECTION_ORDER } from './sections';
import { SettingsListScreen } from './SettingsListScreen';
import { SettingsSectionScreen } from './SettingsSectionScreen';
import { searchPhoneSettings } from './settingsSearch';

jest.mock('react-native-safe-area-context', () => ({
    useSafeAreaInsets: () => ({ top: 0, bottom: 0, left: 0, right: 0 }),
    SafeAreaProvider: ({ children }: { children: unknown }) => children,
}));
jest.mock('expo-constants', () => ({ __esModule: true, default: { expoConfig: { version: 'test' } } }));

const mockPush = jest.fn();
let mockParams: Record<string, string> = {};
jest.mock('expo-router', () => ({
    useIsFocused: () => true,
    useRouter: () => ({ replace: jest.fn(), back: jest.fn(), push: mockPush, canGoBack: () => true }),
    useLocalSearchParams: () => mockParams,
    router: { push: (...args: unknown[]) => mockPush(...args) },
    Redirect: ({ href }: { href: string }) => {
        const { Text } = jest.requireActual('react-native');
        return <Text testID="redirect">{href}</Text>;
    },
}));

const describeNative = Platform.OS === 'web' ? describe.skip : describe;
const wrap = (node: React.ReactNode) => (
    <QueryClientProvider client={new QueryClient({ defaultOptions: { queries: { retry: false, gcTime: Infinity } } })}>
        <GaiaClientProvider client={createFakeClient({})}>
            <ThemeProvider>{node}</ThemeProvider>
        </GaiaClientProvider>
    </QueryClientProvider>
);

beforeEach(() => mockPush.mockClear());

describe('Skills moved to the side menu', () => {
    it('has no Settings section of its own', () => {
        expect(SECTION_ORDER).not.toContain('skills');
    });

    it('openSettings("skills") opens the Skills screen', () => {
        const nav = { push: jest.fn() };
        openSettings('skills', undefined, undefined, nav);
        expect(nav.push).toHaveBeenCalledWith('/skills');
    });

    it('settings search still finds Skills, by section and by its link setting', () => {
        const hits = searchPhoneSettings('skills', 'en');
        expect(hits.some((h) => h.section === 'skills' && !h.setting)).toBe(true);
        expect(hits.some((h) => h.section === 'skills' && h.label === 'settings.skills.link.title')).toBe(true);
    });
});

describeNative('Skills old routes', () => {
    it('/settings/skills redirects to the Skills screen', async () => {
        mockParams = { section: 'skills' };
        await render(wrap(<SettingsSectionScreen />));
        expect(screen.getByTestId('redirect').props.children).toBe('/skills');
    });

    it('the Settings list has no Skills row, and picking a Skills search hit opens the Skills screen', async () => {
        await render(wrap(<SettingsListScreen />));
        expect(screen.queryByTestId('settings-section-skills')).toBeNull();
        fireEvent.changeText(screen.getByTestId('settings-search'), 'skills');
        fireEvent.press(await screen.findByTestId('settings-hit-settings.section.skills'));
        expect(mockPush).toHaveBeenCalledWith('/skills');
    });
});
