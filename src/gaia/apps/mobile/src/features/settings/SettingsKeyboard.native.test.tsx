// Copyright(C) 2026 Advanced Micro Devices, Inc. All rights reserved.
// SPDX-License-Identifier: MIT

import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { render, screen } from '@testing-library/react-native';
import { Platform } from 'react-native';

import { createFakeClient } from '@/api/fake';
import { GaiaClientProvider } from '@/data';
import { ThemeProvider } from '@/ui';

import { SettingsSectionScreen } from './SettingsSectionScreen';

jest.mock('react-native-safe-area-context', () => ({
    useSafeAreaInsets: () => ({ top: 0, bottom: 0, left: 0, right: 0 }),
    useSafeAreaFrame: () => ({ x: 0, y: 0, width: 390, height: 844 }),
    SafeAreaProvider: ({ children }: { children: unknown }) => children,
}));
jest.mock('expo-constants', () => ({ __esModule: true, default: { expoConfig: { version: 'test' } } }));

const mockRouter = { replace: jest.fn(), back: jest.fn(), push: jest.fn(), canGoBack: jest.fn(() => true) };
let mockParams: Record<string, string> = {};
jest.mock('expo-router', () => ({
    useIsFocused: () => true,
    useRouter: () => mockRouter,
    useLocalSearchParams: () => mockParams,
    router: { push: jest.fn() },
}));

async function open(params: Record<string, string>) {
    mockParams = params;
    await render(
        <QueryClientProvider client={new QueryClient({ defaultOptions: { queries: { retry: false } } })}>
            <GaiaClientProvider client={createFakeClient({})}>
                <ThemeProvider>
                    <SettingsSectionScreen />
                </ThemeProvider>
            </GaiaClientProvider>
        </QueryClientProvider>,
    );
}

beforeEach(() => jest.clearAllMocks());

(Platform.OS === 'web' ? describe.skip : describe)('SET-PRIV-09 number fields stay usable with the keyboard up', () => {
    it('SET-PRIV-09: a Settings section scrolls in the keyboard-aware body, keeps Save in view and closes the keyboard on a drag', async () => {
        await open({ section: 'privacy' });
        const body = await screen.findByTestId('settings-scroll');
        expect(body.props.keyboardDismissMode).toBe('on-drag');
        expect(body.props.bottomOffset).toBe(145);
        expect(body.props.keyboardShouldPersistTaps).toBe('handled');
    });
});
