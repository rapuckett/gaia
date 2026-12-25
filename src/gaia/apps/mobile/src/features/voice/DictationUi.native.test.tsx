// Copyright(C) 2026 Advanced Micro Devices, Inc. All rights reserved.
// SPDX-License-Identifier: MIT

import { fireEvent, render } from '@testing-library/react-native';
import { AccessibilityInfo, Platform, StyleSheet, Text } from 'react-native';
import * as Reanimated from 'react-native-reanimated';

import { ThemeProvider } from '@/ui';

import { DICTATION_IDLE } from './dictation';
import { DictateButton, DictationNotice, LiveText, SendCountdown, SendingSoonLine } from './DictationUi';
import type { DictationControl } from './useDictation';
import { VoiceNotInBuild, VoiceStepTimeout } from './voiceSteps';

const control = (patch: Partial<DictationControl['state']> = {}): DictationControl => ({
    state: { ...DICTATION_IDLE, ...patch },
    start: async () => undefined,
    stop: () => undefined,
    end: () => undefined,
    sendNow: () => undefined,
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

    it('the countdown draws a ring around Send, with no line under the box', async () => {
        jest.spyOn(Reanimated, 'useReducedMotion').mockReturnValue(false);
        const { getByTestId, queryByTestId } = await render(
            <ThemeProvider>
                <SendCountdown active>
                    <Text testID="send">Send</Text>
                </SendCountdown>
                <SendingSoonLine show />
            </ThemeProvider>,
        );
        expect(getByTestId('dictation-send-ring', { includeHiddenElements: true })).toBeTruthy();
        expect(queryByTestId('dictation-sending-soon')).toBeNull();
    });

    it('the ring follows the button: 4 pt outside its own width and height', async () => {
        jest.spyOn(Reanimated, 'useReducedMotion').mockReturnValue(false);
        const { getByTestId } = await render(
            <ThemeProvider>
                <SendCountdown active>
                    <Text testID="send">Enqueue</Text>
                </SendCountdown>
            </ThemeProvider>,
        );
        const wrapper = getByTestId('send').parent!;
        await fireEvent(wrapper, 'layout', { nativeEvent: { layout: { x: 0, y: 0, width: 118, height: 44 } } });
        const svg = getByTestId('dictation-send-ring', { includeHiddenElements: true }).children[0] as unknown as { props: { width: number; height: number } };
        expect(svg.props.width).toBe(126);
        expect(svg.props.height).toBe(52);
    });

    it('no ring while idle', async () => {
        jest.spyOn(Reanimated, 'useReducedMotion').mockReturnValue(false);
        const { queryByTestId } = await render(
            <ThemeProvider>
                <SendCountdown active={false}>
                    <Text>Send</Text>
                </SendCountdown>
            </ThemeProvider>,
        );
        expect(queryByTestId('dictation-send-ring', { includeHiddenElements: true })).toBeNull();
    });

    it('under Reduce Motion Send dims, a line says it is coming, and the screen reader hears Sending once', async () => {
        jest.spyOn(Reanimated, 'useReducedMotion').mockReturnValue(true);
        const announce = jest.spyOn(AccessibilityInfo, 'announceForAccessibility').mockImplementation(() => undefined);
        const { getByTestId, queryByTestId, getByText, rerender } = await render(
            <ThemeProvider>
                <SendCountdown active>
                    <Text testID="send">Send</Text>
                </SendCountdown>
                <SendingSoonLine show />
            </ThemeProvider>,
        );
        expect(queryByTestId('dictation-send-ring', { includeHiddenElements: true })).toBeNull();
        expect(getByText('Sending in a moment')).toBeTruthy();
        expect(StyleSheet.flatten(getByTestId('send').parent!.props.style).opacity).toBe(0.6);
        await rerender(
            <ThemeProvider>
                <SendCountdown active>
                    <Text testID="send">Send</Text>
                </SendCountdown>
                <SendingSoonLine show />
            </ThemeProvider>,
        );
        expect(announce).toHaveBeenCalledTimes(1);
        expect(announce).toHaveBeenCalledWith('Sending…');
    });
});
