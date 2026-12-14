// Copyright(C) 2026 Advanced Micro Devices, Inc. All rights reserved.
// SPDX-License-Identifier: MIT

import { render, screen, within } from '@testing-library/react-native';
import type { ReactNode } from 'react';
import { Platform } from 'react-native';
import { SafeAreaProvider } from 'react-native-safe-area-context';

import { translator } from '@/i18n/useT';
import { sheetStore } from '@/ui/overlays/sheetStore';

import { SETUP_SCENES } from './devScenes';
import { SetupSceneView } from './SetupSceneView';

jest.mock('expo-constants', () => ({ __esModule: true, default: { expoConfig: { version: 'test' } } }));
// The real provider waits on font files the test environment doesn't have.
jest.mock('@/ui', () => {
    const actual = jest.requireActual('@/ui');
    const { createElement } = jest.requireActual('react');
    return { ...actual, UIProvider: ({ children }: { children: unknown }) => createElement(actual.ThemeProvider, null, createElement(actual.SheetScope, null, children)) };
});

const describeNative = Platform.OS === 'web' ? describe.skip : describe;
const t = translator('en');

const wrap = ({ children }: { children: ReactNode }) => (
    <SafeAreaProvider initialMetrics={{ frame: { x: 0, y: 0, width: 390, height: 800 }, insets: { top: 0, left: 0, right: 0, bottom: 0 } }}>
        {children}
    </SafeAreaProvider>
);

describeNative('setup groups the PC voice models under "Voice on your PC"', () => {
    beforeEach(() => sheetStore.reset());

    it('on the models screen, in the job list', async () => {
        await render(<SetupSceneView found={SETUP_SCENES['models/default']!} />, { wrapper: wrap });
        const group = await screen.findByTestId('setup-pc-voice', undefined, { timeout: 4000 });
        expect(within(group).getByText(t('mobileApp.models.pcVoice.title'))).toBeTruthy();
        expect(within(group).getByText(t('mobileApp.models.pcVoice.lede'))).toBeTruthy();
        expect(within(group).getByText(t('setup.job.speech'))).toBeTruthy();
        expect(within(group).getByText(t('setup.job.voice'))).toBeTruthy();
        expect(within(group).queryByText(t('setup.job.images'))).toBeNull();
    });

    it('on the download screen, among the optional models', async () => {
        await render(<SetupSceneView found={SETUP_SCENES['download/running']!} />, { wrapper: wrap });
        const group = await screen.findByTestId('download-pc-voice', undefined, { timeout: 4000 });
        expect(within(group).getByText(t('mobileApp.models.pcVoice.title'))).toBeTruthy();
        expect(within(group).getByText(t('setup.purpose.speech'))).toBeTruthy();
        expect(within(group).getByText(t('setup.purpose.voice'))).toBeTruthy();
        expect(within(group).queryByText(t('setup.purpose.image_creation'))).toBeNull();
    });
});
