// Copyright(C) 2026 Advanced Micro Devices, Inc. All rights reserved.
// SPDX-License-Identifier: MIT

import { act, fireEvent, render, screen } from '@testing-library/react-native';
import * as Clipboard from 'expo-clipboard';
import { Alert, Linking, Platform } from 'react-native';

import { translator } from '@/i18n/useT';
import { openLinkFromPress } from '@/platform/openLink';
import { ThemeProvider } from '@/ui';

import About from './About';

jest.mock('expo-clipboard', () => ({ setStringAsync: jest.fn(async () => true) }));
jest.mock('expo-constants', () => ({ __esModule: true, default: { expoConfig: { version: '1.0' } } }));
jest.mock('expo-router', () => ({ router: { push: jest.fn() } }));
jest.mock('@/platform/openLink', () => ({ openLinkFromPress: jest.fn() }));

const t = translator('en');
const describeNative = Platform.OS === 'web' ? describe.skip : describe;
const press = (testID: string) => act(async () => void fireEvent.press(screen.getByTestId(testID)));

describeNative('About', () => {
    afterEach(() => jest.restoreAllMocks());

    it('always links the privacy policy, in the in-app browser', async () => {
        await render(<About />, { wrapper: ThemeProvider });
        await act(async () => void fireEvent.press(screen.getByText(t('mobileApp.about.privacy'))));
        expect(openLinkFromPress).toHaveBeenCalledWith('https://extropolis.ai/privacy/', { inApp: true });
    });

    it('has no What\'s new or GitHub problem report, and says where to report an answer', async () => {
        await render(<About />, { wrapper: ThemeProvider });
        expect(screen.queryByText(t('settings.about.whatsNew'))).toBeNull();
        expect(screen.queryByText(t('settings.about.report'))).toBeNull();
        expect(screen.getByText(t('mobileApp.about.reportAnswerHint'))).toBeTruthy();
        expect(t('mobileApp.about.reportAnswerHint')).toContain(t('mobileApp.answerReport.action'));
    });

    it('drafts a support mail with the version on the last line', async () => {
        const open = jest.spyOn(Linking, 'openURL').mockResolvedValue(undefined);
        await render(<About />, { wrapper: ThemeProvider });
        await press('about-support');
        expect(open).toHaveBeenCalledWith('mailto:support@extropolis.ai?subject=GAIA%20support&body=%0D%0A%0D%0AGAIA%20v1.0');
    });

    it('offers to copy the address when no mail app takes the draft', async () => {
        jest.spyOn(console, 'warn').mockImplementation(() => undefined);
        jest.spyOn(Linking, 'openURL').mockRejectedValue(new Error('no app'));
        const alert = jest.spyOn(Alert, 'alert').mockImplementation(() => undefined);
        await render(<About />, { wrapper: ThemeProvider });
        await press('about-support');
        const [title, message, buttons] = alert.mock.calls[0]!;
        expect(title).toBe('No email app is set up.');
        expect(message).toBe('support@extropolis.ai');
        expect(buttons!.map((b) => b.text)).toEqual(['Cancel', 'Copy the address']);
        await act(async () => buttons![1]!.onPress!());
        expect(Clipboard.setStringAsync).toHaveBeenCalledWith('support@extropolis.ai');
        expect(screen.getByText(t('settings.about.copied'))).toBeTruthy();
    });
});
