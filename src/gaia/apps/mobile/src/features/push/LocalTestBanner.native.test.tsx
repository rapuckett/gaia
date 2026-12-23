// Copyright(C) 2026 Advanced Micro Devices, Inc. All rights reserved.
// SPDX-License-Identifier: MIT

import { act, fireEvent, render, screen } from '@testing-library/react-native';
import { Linking, Platform } from 'react-native';

import { translator } from '@/i18n/useT';
import { ThemeProvider } from '@/ui';

import { LocalTestBanner, TEST_SENT_MS } from './LocalTestBanner';
import { refreshPermission } from './pushService';
import { showTestBanner } from './testBanner';

jest.mock('expo-constants', () => ({ __esModule: true, default: { expoConfig: { version: 'test' } } }));
jest.mock('./pushService', () => ({ refreshPermission: jest.fn() }));
jest.mock('./testBanner', () => ({ showTestBanner: jest.fn() }));

const describeNative = Platform.OS === 'web' ? describe.skip : describe;
const t = translator('en');
const permission = refreshPermission as jest.Mock;
const show = showTestBanner as jest.Mock;

const mount = () => render(<LocalTestBanner />, { wrapper: ThemeProvider });
const tap = async () => {
    await mount();
    await act(async () => fireEvent.press(screen.getByTestId('notify-test-local')));
};

describeNative('the local test banner', () => {
    afterEach(() => {
        jest.clearAllMocks();
        jest.useRealTimers();
    });

    it('with permission, shows the banner at once, says it was sent, then fades the line out after 5 s', async () => {
        jest.useFakeTimers();
        permission.mockResolvedValue('granted');
        show.mockResolvedValue(undefined);
        await tap();
        expect(show).toHaveBeenCalledWith(t('mobileApp.notify.testBody'));
        expect(screen.getByText(t('mobileApp.notify.testSent'))).toBeTruthy();
        await act(async () => jest.advanceTimersByTime(TEST_SENT_MS + 1_000));
        expect(screen.queryByText(t('mobileApp.notify.testSent'))).toBeNull();
    });

    it('without permission, shows a warning with a way to the phone settings and sends nothing', async () => {
        permission.mockResolvedValue('denied');
        const open = jest.spyOn(Linking, 'openSettings').mockResolvedValue(undefined);
        await tap();
        expect(show).not.toHaveBeenCalled();
        expect(screen.getByText(t('mobileApp.notify.testOff'))).toBeTruthy();
        await act(async () => fireEvent.press(screen.getByText(t('mobileApp.notify.openPhoneSettings'))));
        expect(open).toHaveBeenCalled();
    });

    it('is never silent when the phone refuses the banner', async () => {
        const error = jest.spyOn(console, 'error').mockImplementation(() => undefined);
        permission.mockResolvedValue('granted');
        show.mockRejectedValue(new Error('scheduler unavailable'));
        await tap();
        expect(screen.getByTestId('notify-test-failed')).toBeTruthy();
        expect(error).toHaveBeenCalled();
    });
});
