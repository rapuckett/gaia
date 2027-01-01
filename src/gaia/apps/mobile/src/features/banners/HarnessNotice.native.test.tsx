// Copyright(C) 2026 Advanced Micro Devices, Inc. All rights reserved.
// SPDX-License-Identifier: MIT

import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { fireEvent, render, screen, waitFor } from '@testing-library/react-native';
import type { ReactElement, ReactNode } from 'react';
import { Platform } from 'react-native';
import { SafeAreaProvider } from 'react-native-safe-area-context';

import { createFakeClient, harnessIn } from '@/api/fake';
import { GaiaApiError } from '@/api/errors';
import { GaiaClientProvider, useSelectModel } from '@/data';
import { openSettings } from '@/features/settings/openSettings';
import { translator } from '@/i18n/useT';
import { Button, ThemeProvider } from '@/ui';

import { useFeaturesChangedStore } from '@/state/featuresChanged';

import { FeaturesChangedNotice, HarnessNotice } from './HarnessNotice';

jest.mock('expo-constants', () => ({ __esModule: true, default: { expoConfig: { version: 'test' } } }));
let mockFocused = true;
jest.mock('@/platform/useScreenFocused', () => ({ useScreenFocused: () => mockFocused }));
jest.mock('@/features/settings/openSettings', () => ({ openSettings: jest.fn() }));

const describeNative = Platform.OS === 'web' ? describe.skip : describe;
const t = translator('en');

function Switch({ to }: { to: string }) {
    const select = useSelectModel();
    return <Button variant="secondary" label="switch" onPress={() => select.mutate(to)} testID="switch-model" />;
}

async function mount(client: ReturnType<typeof createFakeClient>, ui: ReactElement = <HarnessNotice />) {
    const wrapper = ({ children }: { children: ReactNode }) => (
        <QueryClientProvider client={new QueryClient({ defaultOptions: { queries: { retry: false }, mutations: { retry: false } } })}>
            <GaiaClientProvider client={client}>
                <SafeAreaProvider initialMetrics={{ frame: { x: 0, y: 0, width: 390, height: 800 }, insets: { top: 0, left: 0, right: 0, bottom: 0 } }}>
                    <ThemeProvider>{children}</ThemeProvider>
                </SafeAreaProvider>
            </GaiaClientProvider>
        </QueryClientProvider>
    );
    await render(ui, { wrapper });
}

describeNative('the lighter-mode notice', () => {
    it("names the mode on your PC and what is off, and Keep marks it seen", async () => {
        const client = createFakeClient({ harness: harnessIn('light', { notice: true }) });
        await mount(client);
        expect(await screen.findByText(/^GAIA is running in .?Light.? on your PC to save memory\.$/)).toBeTruthy();
        expect(screen.getByText(/^Turned off: .?Memory, Document search, Image reading, Skills, Pictures, Music and speech, Email and calendar, Helper agents.?\.$/)).toBeTruthy();
        fireEvent.press(screen.getByTestId('harness-notice-keep'));
        await waitFor(() => expect(screen.queryByTestId('harness-notice')).toBeNull());
        expect(client.harnessCalls).toEqual(['notice']);
    });

    it('Use everything asks for Full, and a refusal stays on the notice in our words', async () => {
        const client = createFakeClient({ harness: harnessIn('light', { notice: true }), harnessError: new GaiaApiError(409, 'busy', undefined, undefined, { status: 'features_chat_busy' }) });
        await mount(client);
        fireEvent.press(await screen.findByText(t('harnessNotice.useAll')));
        expect(await screen.findByText(t('features.error.chatBusy'))).toBeTruthy();
        expect(client.harnessCalls).toEqual([{ mode: 'full', overrides: {} }]);
    });

    it('shows nothing once the notice has been seen', async () => {
        await mount(createFakeClient({ harness: harnessIn('light') }));
        await waitFor(() => expect(screen.queryByTestId('harness-notice')).toBeNull());
        expect(screen.queryByTestId('harness-notice-read-failed')).toBeNull();
    });
});

const ACTIVE = { provider: 'local', model: 'Gemma-4-E4B-it-GGUF', display_name: 'Gemma 4 E4B', label: null, remote: false, is_default: true, downloaded: true } as const;

describeNative('the after-switch notice', () => {
    beforeEach(() => {
        useFeaturesChangedStore.getState().dismiss();
        jest.mocked(openSettings).mockClear();
    });

    it('after a model switch names the model, the size and what went on and off, and Features opens that pane', async () => {
        const client = createFakeClient({
            activeModel: ACTIVE,
            featuresChanged: { mode: 'balanced', reason: 'model', turned_on: ['memory', 'full_model_server'], turned_off: ['pictures', 'email'] },
        });
        await mount(client, <><Switch to="Qwen3.5-4B-GGUF" /><FeaturesChangedNotice /></>);
        expect(screen.queryByTestId('features-changed-notice')).toBeNull();
        fireEvent.press(screen.getByTestId('switch-model'));
        expect(await screen.findByText(/^With .*Qwen3\.5-4B.* as the chat model, GAIA now runs in .?Balanced.?\.$/)).toBeTruthy();
        expect(screen.getByText(/^Turned on: .?Memory.?\. Turned off: .?Pictures, Email and calendar.?\.$/)).toBeTruthy();
        fireEvent.press(screen.getByText(t('settings.section.features')));
        expect(openSettings).toHaveBeenCalledWith('features');
    });

    it('shares one state: dismissing it in one place clears every other, and a covered screen shows none', async () => {
        useFeaturesChangedStore.getState().set('Qwen3.5-4B-GGUF', { mode: 'light', reason: 'model', turned_on: [], turned_off: ['skills'] });
        await mount(createFakeClient({ activeModel: ACTIVE }), <><FeaturesChangedNotice /><FeaturesChangedNotice /></>);
        await waitFor(() => expect(screen.getAllByTestId('features-changed-notice')).toHaveLength(2));
        fireEvent.press(screen.getAllByLabelText(t('banner.dismiss'))[0]!);
        await waitFor(() => expect(screen.queryAllByTestId('features-changed-notice')).toHaveLength(0));
        mockFocused = false;
        useFeaturesChangedStore.getState().set('x', { mode: 'light', reason: null, turned_on: [], turned_off: ['skills'] });
        await waitFor(() => expect(screen.queryAllByTestId('features-changed-notice')).toHaveLength(0));
        mockFocused = true;
    });

    it('closes with its dismiss button, and a switch that changed nothing shows nothing', async () => {
        useFeaturesChangedStore.getState().set('Qwen3.5-4B-GGUF', { mode: 'light', reason: 'model', turned_on: [], turned_off: ['skills'] });
        await mount(createFakeClient({ activeModel: ACTIVE }), <FeaturesChangedNotice />);
        expect(await screen.findByTestId('features-changed-notice')).toBeTruthy();
        fireEvent.press(screen.getByLabelText(t('banner.dismiss')));
        await waitFor(() => expect(screen.queryByTestId('features-changed-notice')).toBeNull());
        useFeaturesChangedStore.getState().set('x', { mode: 'light', reason: null, turned_on: ['full_model_server'], turned_off: [] });
        await waitFor(() => expect(screen.queryByTestId('features-changed-notice')).toBeNull());
    });
});
