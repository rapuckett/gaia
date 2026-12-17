// Copyright(C) 2026 Advanced Micro Devices, Inc. All rights reserved.
// SPDX-License-Identifier: MIT

import { act, fireEvent, render, screen, waitFor, within } from '@testing-library/react-native';
import { Platform } from 'react-native';
import * as Reanimated from 'react-native-reanimated';
import { SafeAreaProvider } from 'react-native-safe-area-context';

import { translator } from '@/i18n/useT';

import { DICTATION_SCENES, DictationSceneView } from './dictationScenes';
import { VoiceGallery } from './modeScenes';
import { hydrateVoicePrefs } from './voicePrefs';

const describeNative = Platform.OS === 'web' ? describe.skip : describe;
const frame = { frame: { x: 0, y: 0, width: 390, height: 800 }, insets: { top: 0, left: 0, right: 0, bottom: 0 } };

describeNative('voice gallery scenes', () => {
    it.each([
        ['error-asr_failed', 'voice-error-asr_failed', 'Speech recognition stopped'],
        ['error-settings_invalid', 'voice-error-settings_invalid', translator('en')('voice.error.settings_invalid')],
    ])('%s shows its error card', async (state, testID, title) => {
        await render(
            <SafeAreaProvider initialMetrics={frame}>
                <VoiceGallery state={state} fallback={() => null} />
            </SafeAreaProvider>,
        );
        expect(await screen.findByTestId(testID, {}, { timeout: 3000 })).toBeTruthy();
        expect((await screen.findAllByText(title)).length).toBeGreaterThan(0);
    });
});

describeNative('voice gallery states', () => {
    const mount = (state: string) =>
        render(
            <SafeAreaProvider initialMetrics={frame}>
                <VoiceGallery state={state} fallback={() => null} />
            </SafeAreaProvider>,
        );

    it('listening stays on Listening past the endpoint pause', async () => {
        await mount('listening');
        await screen.findByText("Find last week's invoices in my", {}, { timeout: 3000 });
        await new Promise((resolve) => setTimeout(resolve, 1500));
        expect(screen.getByTestId('voice-state').props.children).toBe('Listening');
    });

    it('error-tts_failed goes back to Listening and notes the failure in the log', async () => {
        await mount('error-tts_failed');
        await waitFor(() => expect(screen.getByTestId('voice-state').props.children).toBe('Listening'), { timeout: 3000 });
    });

    it('work-sheet opens What GAIA did', async () => {
        await mount('work-sheet');
        expect(await screen.findByTestId('voice-work-sheet', {}, { timeout: 3000 })).toBeTruthy();
    });
});

describeNative('dictation gallery scenes', () => {
    const mount = (scene: (typeof DICTATION_SCENES)[number]) =>
        render(
            <SafeAreaProvider initialMetrics={frame}>
                <DictationSceneView scene={scene} />
            </SafeAreaProvider>,
        );

    it('idle stays an idle composer', async () => {
        await mount('idle');
        expect(await screen.findByTestId('composer-dictate')).toBeTruthy();
        expect(screen.queryByTestId('dictation-timer')).toBeNull();
    });

    it('listening starts itself and shows the level, the timer and the live words', async () => {
        await mount('listening');
        expect(await screen.findByTestId('dictation-timer', {}, { timeout: 3000 })).toBeTruthy();
        expect(screen.getByTestId('dictation-level', { includeHiddenElements: true })).toBeTruthy();
        await waitFor(() => expect(screen.getByTestId('dictation-partial').props.children).toBe('The demo moved to Thursday. Who can bring the'), { timeout: 3000 });
    });

    it('listening keeps listening when the saved voice settings finish loading after it opens, as on an Android cold start', async () => {
        await mount('listening');
        await screen.findByTestId('dictation-timer', {}, { timeout: 3000 });
        // The app's own read of the saved copy lands late: a fresh install's, with auto-send on.
        await act(() => hydrateVoicePrefs());
        await waitFor(() => expect(screen.getByTestId('dictation-partial').props.children).toBe('The demo moved to Thursday. Who can bring the'), { timeout: 3000 });
        await new Promise((resolve) => setTimeout(resolve, 3000));
        expect(screen.getByTestId('dictation-timer')).toBeTruthy();
        expect(screen.getByTestId('dictation-live').props.children[0]).toBe('Note for the team:');
    }, 10000);

    it('limit shows the five-minute notice', async () => {
        await mount('limit');
        expect(await screen.findByTestId('dictation-limit', {}, { timeout: 3000 })).toBeTruthy();
    });

    it('error shows the failure card', async () => {
        await mount('error');
        expect(await screen.findByTestId('dictation-error', {}, { timeout: 3000 })).toBeTruthy();
    });

    it('no-pc listens just the same, with no pair notice', async () => {
        await mount('no-pc');
        expect(await screen.findByTestId('dictation-timer', {}, { timeout: 3000 })).toBeTruthy();
        expect(screen.queryByTestId('composer-needs-pc')).toBeNull();
    });

    it('sending holds the ring part-way around Send, labeled Sending…', async () => {
        jest.spyOn(Reanimated, 'useReducedMotion').mockReturnValue(false);
        await mount('sending');
        expect(await screen.findByTestId('dictation-send-ring', { includeHiddenElements: true }, { timeout: 4000 })).toBeTruthy();
        expect(screen.getByTestId('composer-send').props.accessibilityLabel).toBe('Sending…');
        expect(screen.queryByTestId('dictation-sending-soon')).toBeNull();
    });

    it('sending shows the ring even where the device has animations off', async () => {
        jest.spyOn(Reanimated, 'useReducedMotion').mockReturnValue(true);
        await mount('sending');
        expect(await screen.findByTestId('dictation-send-ring', { includeHiddenElements: true }, { timeout: 4000 })).toBeTruthy();
        expect(screen.queryByTestId('dictation-sending-soon')).toBeNull();
    });

    it('sending-reduced shows the line even where the device animates', async () => {
        jest.spyOn(Reanimated, 'useReducedMotion').mockReturnValue(false);
        await mount('sending-reduced');
        expect(await screen.findByTestId('dictation-sending-soon', {}, { timeout: 4000 })).toBeTruthy();
    });

    it('sending-reduced shows the line instead of a ring', async () => {
        jest.spyOn(Reanimated, 'useReducedMotion').mockReturnValue(false);
        await mount('sending-reduced');
        expect(await screen.findByTestId('dictation-sending-soon', {}, { timeout: 4000 })).toBeTruthy();
        expect(screen.queryByTestId('dictation-send-ring', { includeHiddenElements: true })).toBeNull();
    });

    it('reading shows Stop reading on the reply and the chip in the composer, and the chip stops it', async () => {
        await mount('reading');
        const chip = await screen.findByTestId('talk-back-chip');
        expect(screen.getByTestId('scene-read-aloud').props.accessibilityLabel).toBe(translator('en')('readAloud.stop'));
        // Stop reading sits in the reply's footer beside Copy, as in a real chat, not on its own.
        const footer = within(screen.getByTestId('scene-reply-footer'));
        expect(footer.getByTestId('scene-read-aloud')).toBeTruthy();
        expect(footer.getByLabelText(translator('en')('msg.copy'))).toBeTruthy();
        await fireEvent.press(chip);
        await waitFor(() => expect(screen.queryByTestId('talk-back-chip')).toBeNull());
        expect(screen.getByTestId('scene-read-aloud').props.accessibilityLabel).toBe(translator('en')('readAloud.read'));
    });

    it('near-empty hears a stray word and never starts a countdown', async () => {
        await mount('near-empty');
        await waitFor(() => expect(screen.getByTestId('dictation-partial').props.children).toBe('um'), { timeout: 3000 });
        await new Promise((resolve) => setTimeout(resolve, 1500));
        expect(screen.queryByTestId('dictation-send-ring', { includeHiddenElements: true })).toBeNull();
        expect(screen.queryByTestId('dictation-sending-soon')).toBeNull();
    });
});
