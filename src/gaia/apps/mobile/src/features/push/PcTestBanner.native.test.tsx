// Copyright(C) 2026 Advanced Micro Devices, Inc. All rights reserved.
// SPDX-License-Identifier: MIT

import { act, fireEvent, render, screen } from '@testing-library/react-native';
import { Platform } from 'react-native';

import { translator } from '@/i18n/useT';
import { ThemeProvider } from '@/ui';

import { PcTestBannerView, type PcTestOutcome } from './PcTestBanner';

jest.mock('expo-constants', () => ({ __esModule: true, default: { expoConfig: { version: 'test' } } }));

const describeNative = Platform.OS === 'web' ? describe.skip : describe;
const t = translator('en');
const rejected: PcTestOutcome = { kind: 'result', result: { status: 'relay_error', reason: 'x', reason_code: 'relay_rejected' } };

const mount = async (outcome: PcTestOutcome, blocked = false, onSetUp = jest.fn()) => {
    await render(<PcTestBannerView outcome={outcome} busy={false} blocked={blocked} onTest={jest.fn()} onSetUp={onSetUp} />, { wrapper: ThemeProvider });
    return onSetUp;
};

describeNative('the PC test banner', () => {
    it('a relay that refused this phone says push was turned off and offers to set up again', async () => {
        const onSetUp = await mount(rejected);
        expect(screen.getByText(t('mobileApp.notify.testPcRejected'))).toBeTruthy();
        expect(screen.queryByTestId('notify-test-pc-relay-error')).toBeNull();
        await act(async () => fireEvent.press(screen.getByText(t('mobileApp.notify.testPcSetUpAgain'))));
        expect(onSetUp).toHaveBeenCalled();
    });

    it('a plain relay error still shows the PC\'s own sentence', async () => {
        await mount({ kind: 'result', result: { status: 'relay_error', reason: 'The push service didn\'t accept it.' } });
        expect(screen.getByText('The push service didn\'t accept it.')).toBeTruthy();
        expect(screen.queryByText(t('mobileApp.notify.testPcSetUpAgain'))).toBeNull();
    });

    it('the sent line carries the Focus hint', async () => {
        await mount({ kind: 'result', result: { status: 'sent', reason: '' } });
        expect(screen.getByText(`${t('mobileApp.notify.testPcSent')} ${t('mobileApp.notify.testNoBanner')}`)).toBeTruthy();
    });
});
