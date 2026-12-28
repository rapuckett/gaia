// Copyright(C) 2026 Advanced Micro Devices, Inc. All rights reserved.
// SPDX-License-Identifier: MIT

import { act, render, screen } from '@testing-library/react-native';
import { AccessibilityInfo, Dimensions, Platform } from 'react-native';
import * as reanimated from 'react-native-reanimated';
import { SafeAreaProvider } from 'react-native-safe-area-context';

import { APPROVAL_ARM_MS } from '@webui/utils/permissionPrompts.core';

import { prompt } from '@/test-support/approvalPhone';
import { ThemeProvider } from '@/ui';
import { SheetHost } from '@/ui/overlays/SheetHost';
import { motion } from '@/ui/tokens/generated';

import { PermissionPrompt } from './PermissionPrompt';
import { CARD_FADE_MS } from './useEntered';

const describeNative = Platform.OS === 'web' ? describe.skip : describe;

// The card's real fade, which jest.setup.js leaves out.
jest.mock('./useEntered', () => jest.requireActual('./useEntered'));
// Its ripple is a native command, which Jest has none of.
jest.mock('react-native/Libraries/Components/Pressable/useAndroidRippleForView', () => ({ __esModule: true, default: () => null }));

const FADE_MS = Platform.OS === 'android' ? motion.duration.standard : CARD_FADE_MS;
const answer = jest.fn();
const pass = (ms: number) => act(async () => { jest.advanceTimersByTime(ms); });
/** A finger down and up again on Allow, now. */
const tap = () =>
    act(async () => {
        const { props } = screen.getByTestId('perm-allow');
        const event = { persist: () => {}, currentTarget: { measure: () => {} }, nativeEvent: { timestamp: performance.now(), touches: [], changedTouches: [], pageX: 0, pageY: 0 } };
        props.onResponderGrant(event);
        props.onResponderRelease(event);
    });
/** The line is seen, not read out: the tap announces it in full. */
const readFirst = () => screen.queryByTestId('perm-arming-wait', { includeHiddenElements: true });

describeNative('a tap on Allow while the card fades in', () => {
    let said: jest.SpyInstance;
    let saved: ReturnType<typeof Dimensions.get>;
    beforeAll(() => {
        saved = Dimensions.get('window');
        Dimensions.set({ window: { ...saved, width: 390, height: 844, fontScale: 1 } });
    });
    afterAll(() => Dimensions.set({ window: saved }));
    beforeEach(() => {
        jest.useFakeTimers();
        answer.mockClear();
        jest.spyOn(reanimated, 'useReducedMotion').mockReturnValue(false);
        said = jest.spyOn(AccessibilityInfo, 'announceForAccessibility').mockImplementation(() => {});
    });
    afterEach(() => {
        jest.restoreAllMocks();
        jest.useRealTimers();
    });

    it.each([
        ['as it starts', 0],
        ['halfway', FADE_MS / 2],
        ['at its end', FADE_MS - 1],
        ['once the wait would be over without it', APPROVAL_ARM_MS + FADE_MS - 1],
    ])('%s says to read it first, out loud too, and answers nothing; one after the wait counts', async (_when, at) => {
        await render(
            <SafeAreaProvider initialMetrics={{ frame: { x: 0, y: 0, width: 390, height: 844 }, insets: { top: 0, left: 0, right: 0, bottom: 0 } }}>
                <ThemeProvider>
                    <SheetHost>
                        <PermissionPrompt prompt={prompt('run_shell_command', { command: 'git status' })} onAnswer={answer} keepClear={56} />
                    </SheetHost>
                </ThemeProvider>
            </SafeAreaProvider>,
        );
        await pass(Math.min(at, FADE_MS));
        await pass(at - Math.min(at, FADE_MS));
        expect(readFirst()).toBeNull();
        said.mockClear();
        await tap();
        expect(readFirst()).toHaveTextContent('Read it first.');
        expect(said.mock.calls).toEqual([['Read it first. The buttons work in a moment.']]);
        expect(answer).not.toHaveBeenCalled();

        // In two steps: the wait starts from what is rendered at the fade's end.
        const left = Math.max(0, FADE_MS - at);
        await pass(left);
        await pass(FADE_MS + APPROVAL_ARM_MS - at - left);
        expect(answer).not.toHaveBeenCalled();
        await tap();
        expect(answer.mock.calls).toEqual([['once']]);
    });
});
