// Copyright(C) 2026 Advanced Micro Devices, Inc. All rights reserved.
// SPDX-License-Identifier: MIT

import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { render, screen, within } from '@testing-library/react-native';
import type { ReactNode } from 'react';
import { Platform } from 'react-native';
import { SafeAreaProvider } from 'react-native-safe-area-context';

import type { RunModeCapability, RunModesView, Settings } from '@/api/client.types';
import { GaiaApiError } from '@/api/errors';
import { createFakeClient, ONE_AGENT, TWO_AGENTS, type FakeClientData } from '@/api/fake';
import { GaiaClientProvider } from '@/data';
import { translator } from '@/i18n/useT';
import { ThemeProvider } from '@/ui';
import { SheetHost } from '@/ui/overlays/SheetHost';

import RunMode from './RunMode';

jest.mock('expo-constants', () => ({ __esModule: true, default: { expoConfig: { version: 'test' } } }));
jest.mock('../openSettings', () => ({ openSettings: jest.fn() }));

const describeNative = Platform.OS === 'web' ? describe.skip : describe;
const t = translator('en');

const chat = { model: 'Gemma-4-E4B-it-GGUF', display_name: 'Gemma 4 E4B', provider: 'local', provider_name: null, default_model: 'Gemma-4-E4B-it-GGUF', default_display_name: 'Gemma 4 E4B', customized: false } as const;
const cap = (id: RunModeCapability['id'], settings: RunModeCapability['settings']): RunModeCapability => ({ id, place: 'local', model: `${id}-model`, display_name: `${id} model`, unavailable: null, cloud_note: null, settings });
const MODES: RunModesView = {
    active: 'local',
    modes: [{ id: 'local', active: true, chat, capabilities: [cap('documents', null), cap('speech_to_text', null), cap('images', 'images')] }],
};
const withImages = (images: RunModeCapability): RunModesView => ({ ...MODES, modes: [{ ...MODES.modes[0]!, capabilities: [cap('documents', null), cap('speech_to_text', null), images] }] });

async function mount(agent: 'gaiapy' | 'gaiacpp', images: RunModeCapability = cap('images', 'images'), agentPrograms: FakeClientData['agentPrograms'] = { ...TWO_AGENTS, current: agent }) {
    const client = createFakeClient({
        agentPrograms,
        runModes: withImages(images),
        settings: { flagship_agent: agent } as Settings,
        providers: { providers: [{ id: 'local', name: 'Local', remote: false, privacy_notice: '', configured: true, blocked: false }], lemonade_error: null },
    });
    const wrapper = ({ children }: { children: ReactNode }) => (
        <QueryClientProvider client={new QueryClient({ defaultOptions: { queries: { retry: false } } })}>
            <GaiaClientProvider client={client}>
                <SafeAreaProvider initialMetrics={{ frame: { x: 0, y: 0, width: 390, height: 800 }, insets: { top: 0, left: 0, right: 0, bottom: 0 } }}>
                    <ThemeProvider>
                        <SheetHost>{children}</SheetHost>
                    </ThemeProvider>
                </SafeAreaProvider>
            </GaiaClientProvider>
        </QueryClientProvider>
    );
    await render(<RunMode />, { wrapper });
    await screen.findByTestId('run-mode-card-local');
}

describeNative('Settings › Run mode on Fast and light', () => {
    it('says documents search by words, turns off speech and images, and drops the image Change link', async () => {
        await mount('gaiacpp');
        await screen.findByText(t('runMode.documents.keywordOnly'));
        expect(screen.getAllByText(t('runMode.unavailable.fast_agent'))).toHaveLength(2);
        expect(within(screen.getByTestId('run-mode-cap-local-images')).queryByText(t('runMode.settings.change'))).toBeNull();
    });

    it.each([
        ['lists one agent', ONE_AGENT],
        ['fails to list its agents', new GaiaApiError(500, 'unreadable')],
    ])('shows no limits while the PC %s', async (_name, agentPrograms) => {
        await mount('gaiacpp', undefined, agentPrograms);
        expect(await screen.findByText(/images model/)).toBeTruthy();
        expect(screen.queryByText(t('runMode.documents.keywordOnly'))).toBeNull();
        expect(screen.queryByText(t('runMode.unavailable.fast_agent'))).toBeNull();
        expect(within(screen.getByTestId('run-mode-cap-local-images')).getByText(t('runMode.settings.change'))).toBeTruthy();
    });

    it('keeps the model lines and the image Change link on the full agent', async () => {
        await mount('gaiapy');
        expect(await screen.findByText(/images model/)).toBeTruthy();
        expect(screen.queryByText(t('runMode.documents.keywordOnly'))).toBeNull();
        expect(within(screen.getByTestId('run-mode-cap-local-images')).getByText(t('runMode.settings.change'))).toBeTruthy();
    });

    it('a capability turned off in Features says so, with no model line and no Change link', async () => {
        await mount('gaiapy', { ...cap('images', 'images'), unavailable: 'features' });
        expect(await screen.findByText(t('runMode.unavailable.features'))).toBeTruthy();
        expect(within(screen.getByTestId('run-mode-cap-local-images')).queryByText(t('runMode.settings.change'))).toBeNull();
        expect(screen.queryByText(/images model/)).toBeNull();
    });
});
