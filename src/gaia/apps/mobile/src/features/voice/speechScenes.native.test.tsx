// Copyright(C) 2026 Advanced Micro Devices, Inc. All rights reserved.
// SPDX-License-Identifier: MIT

import { fireEvent, render, screen } from '@testing-library/react-native';
import { Platform } from 'react-native';
import { SafeAreaProvider } from 'react-native-safe-area-context';

import { keepTogether } from '@webui/i18n/registry';

import { translator } from '@/i18n/useT';
import { UIProvider } from '@/ui';

import { SpeechSceneView, type SpeechSceneName } from './speechScenes';
import { VoiceNoTarget, type OfflineChoice } from './VoiceNoTarget';

const describeNative = Platform.OS === 'web' ? describe.skip : describe;
const frame = { frame: { x: 0, y: 0, width: 390, height: 800 }, insets: { top: 0, left: 0, right: 0, bottom: 0 } };
const t = translator('en');
const english = { language: keepTogether('English (United States)') };

const mount = (name: SpeechSceneName) =>
    render(
        <SafeAreaProvider initialMetrics={frame}>
            <SpeechSceneView name={name} />
        </SafeAreaProvider>,
    );

describeNative('dictation on a phone that cannot recognize speech', () => {
    it.each([
        ['dictation-language-ios', t('mobileApp.voice.missing.title', english), t('mobileApp.voice.missing.ios')],
        ['dictation-language-android', t('mobileApp.voice.missing.title', english), t('mobileApp.voice.missing.android')],
        ['dictation-old-os', t('mobileApp.voice.oldOs.title'), t('mobileApp.voice.oldOs.body')],
        ['dictation-permission', t('mobileApp.voice.noPermission.title'), t('mobileApp.voice.noPermission.body')],
        ['dictation-restricted', t('mobileApp.voice.restricted.title'), t('mobileApp.voice.restricted.body')],
        ['dictation-restricted-android', t('mobileApp.voice.restricted.title'), t('mobileApp.voice.restricted.body.android')],
    ] as const)('%s: a tap on the mic shows the reason above the box, which keeps its text', async (name, title, body) => {
        await mount(name);
        expect(await screen.findByTestId('dictation-unavailable', {}, { timeout: 3000 })).toBeTruthy();
        expect(screen.getByText(title)).toBeTruthy();
        expect(screen.getByText(body)).toBeTruthy();
        expect(!!screen.queryByText(t('mobileApp.voice.openSettings'))).toBe(name === 'dictation-permission');
        expect(screen.getByDisplayValue('Note for the team:')).toBeTruthy();
        expect(screen.queryByTestId('dictation-timer')).toBeNull();
    });
});

describeNative('the Android restricted dictation scene', () => {
    it('presses the mic once the fake speech has answered, and shows the restricted notice without starting to listen', async () => {
        await mount('dictation-restricted-android');
        expect(await screen.findByText(t('mobileApp.voice.restricted.title'), {}, { timeout: 3000 })).toBeTruthy();
        expect(screen.getByText(t('mobileApp.voice.restricted.body.android'))).toBeTruthy();
        expect(screen.queryByTestId('dictation-timer')).toBeNull();
    });
});

describeNative('voice mode on a phone that cannot recognize speech', () => {
    it.each([
        ['mode-language-ios', t('mobileApp.voice.missing.title', english)],
        ['mode-language-android', t('mobileApp.voice.missing.title', english)],
        ['mode-old-os', t('mobileApp.voice.oldOs.title')],
        ['mode-permission', t('mobileApp.voice.noPermission.title')],
        ['mode-restricted', t('mobileApp.voice.restricted.title')],
        ['mode-restricted-android', t('mobileApp.voice.restricted.title')],
    ] as const)('%s replaces the orb with the reason, Voice settings and Close', async (name, title) => {
        await mount(name);
        expect(await screen.findByTestId('voice-unavailable')).toBeTruthy();
        expect(screen.getByText(title)).toBeTruthy();
        expect(screen.getByTestId('voice-unavailable-settings')).toBeTruthy();
        expect(screen.getByTestId('voice-unavailable-close')).toBeTruthy();
        expect(!!screen.queryByTestId('voice-unavailable-open-settings')).toBe(name === 'mode-permission');
    });
});

describeNative('voice mode with nothing to talk to', () => {
    const card = async (offline: OfflineChoice) => {
        const calls = { pair: jest.fn(), useOffline: jest.fn(), openOffline: jest.fn(), close: jest.fn() };
        await render(
            <SafeAreaProvider initialMetrics={frame}>
                <UIProvider>
                    <VoiceNoTarget offline={offline} onPair={calls.pair} onUseOffline={calls.useOffline} onOpenOffline={calls.openOffline} onClose={calls.close} />
                </UIProvider>
            </SafeAreaProvider>,
        );
        return calls;
    };

    it('switch off: needs your PC, with Pair and Close only', async () => {
        const calls = await card('off');
        expect(await screen.findByText(t('mobileApp.voice.noTarget.title'))).toBeTruthy();
        expect(screen.getByText(t('mobileApp.voice.noTarget.body'))).toBeTruthy();
        expect(screen.queryByTestId('voice-no-target-offline')).toBeNull();
        expect(screen.queryByTestId('voice-no-target-open-offline')).toBeNull();
        await fireEvent.press(screen.getByTestId('voice-no-target-pair'));
        await fireEvent.press(screen.getByTestId('voice-no-target-close'));
        expect(calls.pair).toHaveBeenCalledTimes(1);
        expect(calls.close).toHaveBeenCalledTimes(1);
    });

    it('switch on, model ready: needs your PC or offline chat, with Use offline chat', async () => {
        const calls = await card('ready');
        expect(await screen.findByText(t('mobileApp.voice.noTarget.titleOffline'))).toBeTruthy();
        await fireEvent.press(screen.getByTestId('voice-no-target-offline'));
        expect(calls.useOffline).toHaveBeenCalledTimes(1);
        expect(screen.queryByTestId('voice-no-target-open-offline')).toBeNull();
    });

    it('switch on, no model: Open offline chat instead', async () => {
        const calls = await card('notReady');
        expect(await screen.findByText(t('mobileApp.voice.noTarget.titleOffline'))).toBeTruthy();
        await fireEvent.press(screen.getByTestId('voice-no-target-open-offline'));
        expect(calls.openOffline).toHaveBeenCalledTimes(1);
        expect(screen.queryByTestId('voice-no-target-offline')).toBeNull();
    });

    it.each([
        ['no-target-off', null],
        ['no-target-not-ready', 'voice-no-target-open-offline'],
        ['no-target-ready', 'voice-no-target-offline'],
    ] as const)('the %s scene reads the offline switch and model as voice mode does', async (name, button) => {
        await mount(name);
        expect(await screen.findByTestId('voice-no-target')).toBeTruthy();
        if (button) expect(await screen.findByTestId(button)).toBeTruthy();
        else expect(screen.queryByTestId('voice-no-target-offline') ?? screen.queryByTestId('voice-no-target-open-offline')).toBeNull();
    });
});
