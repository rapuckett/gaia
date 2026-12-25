// Copyright(C) 2026 Advanced Micro Devices, Inc. All rights reserved.
// SPDX-License-Identifier: MIT

import { act, fireEvent, render, screen } from '@testing-library/react-native';
import type { ReactNode } from 'react';
import { SafeAreaProvider } from 'react-native-safe-area-context';

import { translator } from '@webui/i18n/translator';

import { usePushStore } from '@/features/push/pushStore';
import { openPairing } from '@/features/voice/pairRoute';
import { useDemoStore } from '@/state/demo';
import { UIProvider } from '@/ui';

import Notifications from './Notifications';

jest.mock('@/features/voice/pairRoute', () => ({ openPairing: jest.fn(async () => undefined) }));
jest.mock('expo-router', () => ({ useIsFocused: () => true, router: { push: jest.fn() } }));
jest.mock('expo-constants', () => ({ __esModule: true, default: { expoConfig: { version: 'test' } } }));

const t = translator('en');

const wrapper = ({ children }: { children: ReactNode }) => (
    <SafeAreaProvider initialMetrics={{ frame: { x: 0, y: 0, width: 390, height: 800 }, insets: { top: 0, left: 0, right: 0, bottom: 0 } }}>
        <UIProvider>{children}</UIProvider>
    </SafeAreaProvider>
);

afterEach(async () => act(async () => useDemoStore.setState(useDemoStore.getInitialState())));

describe('Settings › Notifications in the demo', () => {
    it('says it needs the PC, asks for nothing, and its button goes to pairing', async () => {
        useDemoStore.setState({ phase: 'on' });
        await render(<Notifications />, { wrapper });
        expect(screen.getByText(t('mobileApp.push.row.demo'))).toBeTruthy();
        expect(screen.queryByTestId('push-row-turn-on')).toBeNull();
        expect(screen.queryByTestId('notify-test-local')).toBeNull();
        expect(screen.queryByTestId('notify-test-pc')).toBeNull();
        await act(async () => fireEvent.press(screen.getByTestId('push-row-pair')));
        expect(openPairing).toHaveBeenCalledTimes(1);
        expect(usePushStore.getState().explainerOpen).toBe(false);
    });
});
