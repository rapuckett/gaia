// Copyright(C) 2026 Advanced Micro Devices, Inc. All rights reserved.
// SPDX-License-Identifier: MIT

import { act, render, screen } from '@testing-library/react-native';
import { Platform } from 'react-native';

import { useLocaleStore } from '@/state/locale';
import { ThemeProvider } from '@/ui';

import { SettingsListScreen } from './SettingsListScreen';

jest.mock('expo-constants', () => ({ __esModule: true, default: { expoConfig: { version: 'test' } } }));
jest.mock('react-native-safe-area-context', () => ({
    useSafeAreaInsets: () => ({ top: 0, bottom: 0, left: 0, right: 0 }),
    useSafeAreaFrame: () => ({ x: 0, y: 0, width: 390, height: 844 }),
    SafeAreaProvider: ({ children }: { children: unknown }) => children,
}));
jest.mock('expo-router', () => ({
    useRouter: () => ({ replace: jest.fn(), back: jest.fn(), canGoBack: () => true }),
    useIsFocused: () => true,
    router: { push: jest.fn() },
}));

async function heading(locale: string | null, text: string) {
    await act(() => useLocaleStore.getState().setLocale(locale));
    await render(
        <ThemeProvider>
            <SettingsListScreen />
        </ThemeProvider>,
    );
    return screen.getByText(text).props;
}

// Android ignores soft hyphens unless a text asks to hyphenate.
(Platform.OS === 'android' ? describe : describe.skip)('a screen heading on Android', () => {
    afterEach(() => act(() => useLocaleStore.getState().setLocale(null)));

    it('asks for hyphenation at the soft hyphens of a German one, which is read out plain', async () => {
        const props = await heading('de', 'Ein\u00ADstel\u00ADlun\u00ADgen');
        expect(props.android_hyphenationFrequency).toBe('normal');
        expect(props.textBreakStrategy).toBe('simple');
        expect(props.accessibilityLabel).toBe('Einstellungen');
    });

    it('leaves an English one alone', async () => {
        const props = await heading(null, 'Settings');
        expect(props.android_hyphenationFrequency).toBeUndefined();
        expect(props.textBreakStrategy).toBeUndefined();
    });
});
