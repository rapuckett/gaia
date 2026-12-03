// Copyright(C) 2026 Advanced Micro Devices, Inc. All rights reserved.
// SPDX-License-Identifier: MIT

import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { fireEvent, render, screen, waitFor } from '@testing-library/react-native';
import type { ReactNode } from 'react';
import { Platform } from 'react-native';
import { SafeAreaProvider } from 'react-native-safe-area-context';

import { GaiaApiError } from '@/api/errors';
import type { GaiaClient } from '@/api/client.types';
import { GaiaClientProvider } from '@/data';
import { translator } from '@/i18n/useT';
import { ThemeProvider } from '@/ui';

import { SETTINGS_SCENES, settingsSceneClient } from '../devScenes';
import Voice from './Voice';

jest.mock('expo-constants', () => ({ __esModule: true, default: { expoConfig: { version: 'test' } } }));

const describeNative = Platform.OS === 'web' ? describe.skip : describe;
const t = translator('en');

const mount = async (scene: string, override: Partial<GaiaClient> = {}) => {
    const client = Object.assign(settingsSceneClient(SETTINGS_SCENES[scene]), override);
    const wrapper = ({ children }: { children: ReactNode }) => (
        <QueryClientProvider client={new QueryClient({ defaultOptions: { queries: { retry: false } } })}>
            <GaiaClientProvider client={client}>
                <SafeAreaProvider initialMetrics={{ frame: { x: 0, y: 0, width: 390, height: 800 }, insets: { top: 0, left: 0, right: 0, bottom: 0 } }}>
                    <ThemeProvider>{children}</ThemeProvider>
                </SafeAreaProvider>
            </GaiaClientProvider>
        </QueryClientProvider>
    );
    await render(<Voice />, { wrapper });
    await screen.findByTestId('voice-wake-word');
    return client;
};

describeNative('Settings > Voice', () => {
    it('saves a change to the PC and shows the saved value', async () => {
        const client = await mount('voice-settings');
        fireEvent.press(screen.getByTestId('voice-wake-word'));
        await waitFor(async () => expect((await client.getVoiceSettings()).wake_word).toBe(false));
        fireEvent.press(await screen.findByText(t.bare('voice.settings.pushToTalk')));
        await waitFor(async () => expect((await client.getVoiceSettings()).turn_taking).toBe('push_to_talk'));
    });

    it('asks the PC to download a missing model', async () => {
        const client = await mount('voice-models-missing');
        fireEvent.press(await screen.findByTestId('voice-model-kokoro-v1-download'));
        await waitFor(() => expect((client as unknown as { voiceDownloads: string[] }).voiceDownloads).toEqual(['kokoro-v1']));
    });

    it('shows a failed download with the PC reason on its own line, and a refusal as PC-only', async () => {
        await mount('voice-download-failed');
        fireEvent.press(await screen.findByTestId('voice-model-kokoro-v1-download'));
        expect(await screen.findByTestId('voice-download-error')).toBeTruthy();
        expect(screen.getByText('Lemonade could not pull kokoro-v1')).toBeTruthy();
        expect(screen.queryByTestId('voice-models-pc-only')).toBeNull();
    });

    it('a 403 from the PC says to do it on the PC, not that it failed', async () => {
        await mount('voice-download-refused');
        fireEvent.press(await screen.findByTestId('voice-model-kokoro-v1-download'));
        expect(await screen.findByTestId('voice-models-pc-only')).toBeTruthy();
        expect(screen.queryByTestId('voice-download-error')).toBeNull();
    });

    it('a 403 on a setting is the PC-only notice', async () => {
        await mount('voice-settings', { updateVoiceSettings: () => Promise.reject(new GaiaApiError(403, 'Do this on the PC')) });
        fireEvent.press(screen.getByTestId('voice-chime'));
        expect(await screen.findByTestId('voice-pc-only')).toBeTruthy();
        expect(screen.queryByTestId('voice-save-error')).toBeNull();
    });
});
