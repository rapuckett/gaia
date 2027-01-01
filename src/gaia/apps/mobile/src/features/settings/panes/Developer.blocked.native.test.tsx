// Copyright(C) 2026 Advanced Micro Devices, Inc. All rights reserved.
// SPDX-License-Identifier: MIT

import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { render, screen, within } from '@testing-library/react-native';
import { Platform } from 'react-native';
import { SafeAreaProvider } from 'react-native-safe-area-context';

import type { Settings } from '@/api/client.types';
import { PC_ONLY_REFUSAL } from '@/api/constants';
import { GaiaApiError } from '@/api/errors';
import { createFakeClient, ONE_AGENT, TWO_AGENTS, type FakeClientData } from '@/api/fake';
import { GaiaClientProvider } from '@/data';
import { translator } from '@/i18n/useT';
import { UIProvider } from '@/ui';

import Developer from './Developer';

jest.mock('expo-constants', () => ({ __esModule: true, default: { expoConfig: { version: 'test' } } }));
jest.mock('expo-router', () => ({ useIsFocused: () => true, router: { push: jest.fn() }, useRouter: () => ({ push: jest.fn() }), usePathname: () => '/' }));

const describeNative = Platform.OS === 'web' ? describe.skip : describe;
const t = translator('en');
const INTERPRETER = /GAIA_ENGINEERING_PYTHON/;

async function mount(agentPrograms: FakeClientData['agentPrograms'], flagship: Settings['flagship_agent'] = 'gaiacpp', overrides: Partial<ReturnType<typeof createFakeClient>> = {}) {
    const settings = {
        flagship_agent: flagship, developer_mode: true, developer_mode_blocked_by: 'harness', developer_settings_error: '', developer_mode_recommended_model: '',
        developer_coder: 'gaia', developer_coder_model: '', developer_coder_models: [] as string[],
    } as Settings;
    await render(
        <SafeAreaProvider initialMetrics={{ frame: { x: 0, y: 0, width: 390, height: 800 }, insets: { top: 0, left: 0, right: 0, bottom: 0 } }}>
            <UIProvider>
                <QueryClientProvider client={new QueryClient({ defaultOptions: { queries: { retry: false } } })}>
                    <GaiaClientProvider client={{ ...createFakeClient({ settings, agentPrograms }), ...overrides }}>
                        <Developer />
                    </GaiaClientProvider>
                </QueryClientProvider>
            </UIProvider>
        </SafeAreaProvider>,
    );
    await screen.findByTestId('developer-mode');
}
const notice = async () => within(await screen.findByTestId('developer-blocked-harness'));

describeNative('developer mode blocked by the agent', () => {
    it('asks for Full-featured where the PC lists both agents', async () => {
        await mount(TWO_AGENTS);
        expect(await screen.findByText(t('mobileApp.settings.developer.needsFull'))).toBeTruthy();
        expect((await notice()).getByText(t('settings.developer.chooseAgent'))).toBeTruthy();
        expect(screen.queryByText(INTERPRETER)).toBeNull();
    });

    it('names the interpreter setting where the PC lists one agent', async () => {
        await mount(ONE_AGENT);
        expect(await screen.findByText(t('settings.developer.blockedHarness'))).toBeTruthy();
        expect(screen.queryByText(t('settings.developer.chooseAgent'))).toBeNull();
    });

    it('says nothing while the list is loading', async () => {
        await mount(undefined, 'gaiacpp', { getAgentPrograms: () => new Promise<never>(() => undefined) });
        await new Promise((r) => setTimeout(r, 50));
        expect(screen.queryByTestId('developer-blocked-harness')).toBeNull();
    });

    it.each([
        ['failed', new GaiaApiError(500, 'unreadable')],
        ['refused', new GaiaApiError(403, PC_ONLY_REFUSAL)],
    ])('with the list %s still says it is not running, and guesses no reason on gaiacpp', async (_name, agentPrograms) => {
        await mount(agentPrograms);
        expect((await notice()).getByText(t('mobileApp.settings.developer.blockedUnknown'))).toBeTruthy();
        expect(screen.queryByText(INTERPRETER)).toBeNull();
        expect(screen.queryByText(t('mobileApp.settings.developer.needsFull'))).toBeNull();
    });

    it('with the list refused and another agent saved, names the interpreter setting', async () => {
        await mount(new GaiaApiError(403, PC_ONLY_REFUSAL), 'gaiapy');
        expect(await screen.findByText(t('settings.developer.blockedHarness'))).toBeTruthy();
    });
});
