// Copyright(C) 2026 Advanced Micro Devices, Inc. All rights reserved.
// SPDX-License-Identifier: MIT

import { fireEvent, render } from '@testing-library/react-native';
import { Platform, StyleSheet } from 'react-native';

import { ThemeProvider } from '@/ui';

import { DICTATION_IDLE } from './dictation';
import { DictateButton, DictationNotice, LiveText } from './DictationUi';
import type { DictationControl } from './useDictation';
import { VoiceNotInBuild, VoiceStepTimeout } from './voiceSteps';

const control = (patch: Partial<DictationControl['state']> = {}): DictationControl => ({
    state: { ...DICTATION_IDLE, ...patch },
    start: async () => undefined,
    stop: () => undefined,
    dismissNotice: () => undefined,
    level: { get: () => 0, subscribe: () => () => undefined },
});

const describeNative = Platform.OS === 'web' ? describe.skip : describe;

describeNative('dictation UI', () => {
    it('LiveText runs the typed text, finals and italic partial together as one paragraph', async () => {
        const { getByTestId } = await render(
            <ThemeProvider>
                <LiveText text="Note for the team:" committed="The demo moved to Thursday." partial="who can bring the" />
            </ThemeProvider>,
        );
        const para = getByTestId('dictation-live');
        const partial = getByTestId('dictation-partial');
        expect(para.props.children.flat(Infinity).filter((c: unknown) => typeof c === 'string').join('')).toBe('Note for the team: The demo moved to Thursday. ');
        expect(StyleSheet.flatten(partial.props.style).fontStyle).toBe('italic');
        expect(partial.props.children).toBe('who can bring the');
    });

    it('the Stop button is a full 44 pt target labeled Stop dictation', async () => {
        const { getByTestId } = await render(
            <ThemeProvider>
                <DictateButton phase="listening" onPress={() => undefined} />
            </ThemeProvider>,
        );
        const button = getByTestId('composer-dictate');
        expect(button.props.accessibilityLabel).toBe('Stop dictation');
        const style = StyleSheet.flatten(button.props.style);
        expect(style.minWidth).toBeGreaterThanOrEqual(44);
        expect(style.minHeight ?? style.height).toBeGreaterThanOrEqual(44);
    });

    it("a build without the speech module says voice isn't in it, with no retry", async () => {
        const { getByText, queryByText } = await render(
            <ThemeProvider>
                <DictationNotice control={control()} micFailure={new VoiceNotInBuild()} onRetry={() => undefined} />
            </ThemeProvider>,
        );
        expect(getByText("Voice isn't available in this build")).toBeTruthy();
        expect(getByText("This version of GAIA can't listen or speak on the phone. Update the app.")).toBeTruthy();
        expect(queryByText('Try again')).toBeNull();
    });

    it('a check that hung says so, names the call in the details, and Try again taps again', async () => {
        const onRetry = jest.fn();
        const { getByText } = await render(
            <ThemeProvider>
                <DictationNotice control={control()} micFailure={new VoiceStepTimeout('recognitionAvailability', 10_000)} onRetry={onRetry} />
            </ThemeProvider>,
        );
        expect(getByText("The phone didn't answer in time")).toBeTruthy();
        expect(getByText(/recognitionAvailability didn't answer in 10 s/)).toBeTruthy();
        fireEvent.press(getByText('Try again'));
        expect(onRetry).toHaveBeenCalledTimes(1);
    });

    it('a listen that hung reads as a timeout, not a recognizer failure', async () => {
        const { getByText } = await render(
            <ThemeProvider>
                <DictationNotice control={control({ error: { detail: "The phone's listen didn't answer in 15 s.", hung: 'listen' } })} onRetry={() => undefined} />
            </ThemeProvider>,
        );
        expect(getByText("The phone didn't answer in time")).toBeTruthy();
    });
});
