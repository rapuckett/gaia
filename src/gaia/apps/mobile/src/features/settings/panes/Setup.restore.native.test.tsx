// Copyright(C) 2026 Advanced Micro Devices, Inc. All rights reserved.
// SPDX-License-Identifier: MIT

import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { fireEvent, render, screen } from '@testing-library/react-native';
import { Platform } from 'react-native';
import { SafeAreaProvider } from 'react-native-safe-area-context';

import { GaiaClientProvider } from '@/data';
import { SETTINGS_SCENES, settingsSceneClient } from '@/features/settings/devScenes';
import { translator } from '@/i18n/useT';
import { ThemeProvider } from '@/ui';

import Setup from './Setup';

const mockPush = jest.fn();
jest.mock('expo-router', () => ({ useRouter: () => ({ push: mockPush, replace: jest.fn() }), router: { push: jest.fn() } }));
jest.mock('@/features/setup/SetupGate', () => ({ reopenSetup: jest.fn() }));

const describeNative = Platform.OS === 'web' ? describe.skip : describe;
const t = translator('en');

describeNative('Settings > Setup after a failed model restore', () => {
    it('offers Pick a model, which opens Agent & model with Back to Setup', async () => {
        const scene = SETTINGS_SCENES['setup-chat-unusable']!;
        const client = settingsSceneClient(scene);
        await render(
            <QueryClientProvider client={new QueryClient({ defaultOptions: { queries: { retry: false } } })}>
                <GaiaClientProvider client={client}>
                    <SafeAreaProvider initialMetrics={{ frame: { x: 0, y: 0, width: 390, height: 800 }, insets: { top: 0, left: 0, right: 0, bottom: 0 } }}>
                        <ThemeProvider><Setup /></ThemeProvider>
                    </SafeAreaProvider>
                </GaiaClientProvider>
            </QueryClientProvider>,
        );
        await screen.findByText(t('settings.setup.chatUnusable'));
        await fireEvent.press(await screen.findByTestId('setup-pick-model'));
        expect(screen.getByText(t('model.restore.pick'))).toBeTruthy();
        expect(mockPush).toHaveBeenCalledWith({ pathname: '/settings/[section]', params: { section: 'model', from: 'setup' } }, { withAnchor: true });
    });
});
