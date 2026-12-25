// Copyright(C) 2026 Advanced Micro Devices, Inc. All rights reserved.
// SPDX-License-Identifier: MIT

import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { fireEvent, render, screen } from '@testing-library/react-native';
import type { ReactElement } from 'react';
import { Platform } from 'react-native';
import { SafeAreaProvider } from 'react-native-safe-area-context';

import { createFakeClient } from '@/api/fake';
import { RunModeChip } from '@/features/composer/RunModeChip';
import { activeRunMode } from '@/features/composer/runModes';
import { ModelInUse } from '@/features/settings/panes/model/ModelInUse';
import { GaiaClientProvider } from '@/data';
import { ThemeProvider } from '@/ui';
import { SheetHost } from '@/ui/overlays/SheetHost';

import { LOST_ACTIVE } from './lostScene';
import { ModelRestoreNotice } from './ModelRestoreNotice';

jest.mock('expo-constants', () => ({ __esModule: true, default: { expoConfig: { version: 'test' } } }));
const mockPush = jest.fn();
jest.mock('expo-router', () => ({ router: { push: (...args: unknown[]) => mockPush(...args) }, useRouter: () => ({ push: jest.fn() }), usePathname: () => '/' }));

const describeNative = Platform.OS === 'web' ? describe.skip : describe;
const SENTENCE = /OpenRouter isn.t connected any more/;

async function mount(element: ReactElement) {
    const client = createFakeClient({ activeModel: { ...LOST_ACTIVE, restore: { status: 'none', message: null } } });
    const queryClient = new QueryClient({ defaultOptions: { queries: { retry: false, gcTime: Infinity } } });
    await render(
        <QueryClientProvider client={queryClient}>
            <GaiaClientProvider client={client}>
                <SafeAreaProvider initialMetrics={{ frame: { x: 0, y: 0, width: 390, height: 800 }, insets: { top: 0, left: 0, right: 0, bottom: 0 } }}>
                    <ThemeProvider>
                        <SheetHost>{element}</SheetHost>
                    </ThemeProvider>
                </SafeAreaProvider>
            </GaiaClientProvider>
        </QueryClientProvider>,
    );
}

describe('a lost model and where it ran', () => {
    it('is in no mode unless the PC still says it was a cloud one', () => {
        expect(activeRunMode({ ...LOST_ACTIVE, inference_remote: false })).toBeNull();
        expect(activeRunMode({ ...LOST_ACTIVE, inference_remote: false, place: 'local' })).toBeNull();
        expect(activeRunMode({ ...LOST_ACTIVE, provider: 'fireworks', remote: true, place: 'cloud' })).toBe('cloud');
    });
});

describeNative('a lost model on the phone', () => {
    beforeEach(() => mockPush.mockClear());

    it('the chip names the model, says what is wrong and never says Local', async () => {
        await mount(<RunModeChip />);
        const chip = await screen.findByLabelText(/Mistral Large 2411 Instruct.*Not connected/);
        expect(chip.props.accessibilityHint).toMatch(SENTENCE);
        expect(screen.queryByText('Local')).toBeNull();
    });

    it('the notice shows with nothing to restore, and reconnecting opens the model settings', async () => {
        await mount(<ModelRestoreNotice />);
        expect(await screen.findByText(SENTENCE)).toBeTruthy();
        await fireEvent.press(screen.getByTestId('lost-model-connect'));
        expect(mockPush).toHaveBeenCalledWith(expect.objectContaining({ params: expect.objectContaining({ section: 'model', provider: '+add' }) }), expect.anything());
    });

    it('Pick a model opens the model sheet', async () => {
        await mount(<ModelRestoreNotice />);
        await fireEvent.press(await screen.findByTestId('lost-model-pick'));
        expect(await screen.findByTestId('run-mode-customize')).toBeTruthy();
    });

    it('Model in use says the model is gone and shows no size or place chips', async () => {
        await mount(<ModelInUse active={LOST_ACTIVE} readFailed={false} row={null} waitingServer={false} choices={[]} busy={false} onSwitch={() => undefined} />);
        expect(await screen.findByText(SENTENCE)).toBeTruthy();
        expect(screen.getByText('Last model picked')).toBeTruthy();
        expect(screen.queryByText('Cloud')).toBeNull();
    });
});
