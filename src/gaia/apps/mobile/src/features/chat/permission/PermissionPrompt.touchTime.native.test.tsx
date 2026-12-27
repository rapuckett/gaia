// Copyright(C) 2026 Advanced Micro Devices, Inc. All rights reserved.
// SPDX-License-Identifier: MIT

import { act, render, screen } from '@testing-library/react-native';
import { Dimensions, Platform } from 'react-native';
import { SafeAreaProvider } from 'react-native-safe-area-context';

import type { GaiaNotification } from '@webui/types/agent';
import { APPROVAL_ARM_MS } from '@webui/utils/permissionPrompts.core';

import { ThemeProvider } from '@/ui';
import { SheetHost } from '@/ui/overlays/SheetHost';

import { PermissionPrompt } from './PermissionPrompt';
import { UNTIMED_GAP_MS } from './useApprovalArm';

const describeNative = Platform.OS === 'web' ? describe.skip : describe;

// Its ripple is a native command, which Jest has none of.
jest.mock('react-native/Libraries/Components/Pressable/useAndroidRippleForView', () => ({ __esModule: true, default: () => null }));

let mockEntered = true;
jest.mock('./useEntered', () => ({ CARD_FADE_MS: 300, useEntered: () => mockEntered }));

const PROMPT: GaiaNotification = { id: 'p1', type: 'permission_request', agentId: 'gaia', agentName: 'GAIA', title: '', message: '', timestamp: 0, read: false, dismissed: false, priority: 'high', timeoutSeconds: 600, tool: 'run_shell_command', toolArgs: { command: 'git status' } };
const answer = jest.fn();

const mount = () =>
    render(
        <SafeAreaProvider initialMetrics={{ frame: { x: 0, y: 0, width: 390, height: 844 }, insets: { top: 0, left: 0, right: 0, bottom: 0 } }}>
            <ThemeProvider>
                <SheetHost>
                    <PermissionPrompt prompt={PROMPT} onAnswer={answer} keepClear={56} />
                </SheetHost>
            </ThemeProvider>
        </SafeAreaProvider>,
    );
/** A finger down and up again on a button, as the phone delivers both, saying when it came down. */
const touch = (id: string, timestamp?: number) =>
    act(async () => {
        const { props } = screen.getByTestId(id);
        const event = { persist: () => {}, currentTarget: { measure: () => {} }, nativeEvent: { timestamp, touches: [], changedTouches: [], pageX: 0, pageY: 0 } };
        props.onResponderGrant(event);
        props.onResponderRelease(event);
    });
/** A finger that came down at `start`, slides off the button and back, and lifts, as the renderer hands on each part; `other` rests elsewhere. */
const slide = (id: string, start: number, other?: number) =>
    act(async () => {
        const { props } = screen.getByTestId(id);
        const bank = [other === undefined ? undefined : { startTimeStamp: other }, { startTimeStamp: start }];
        const part = (name: string, timestamp: number, pageX: number) => {
            const touch = { identifier: 1, timestamp, pageX, pageY: 10 };
            props[name]({ persist: () => {}, dispatchConfig: { registrationName: name }, touchHistory: { touchBank: bank }, currentTarget: { measure: (cb: (...box: number[]) => void) => cb(0, 0, 100, 48, 1, 1) }, nativeEvent: { ...touch, touches: [touch], changedTouches: [touch] } });
        };
        part('onResponderGrant', start, 10);
        part('onResponderMove', start + 10, 900);
        part('onResponderMove', performance.now(), 10);
        part('onResponderRelease', performance.now(), 10);
    });
/** The line is seen, not read out: the tap announces it in full. */
const readFirst = () => screen.queryByTestId('perm-arming-wait', { includeHiddenElements: true });
const pass = (ms: number) => act(async () => { jest.advanceTimersByTime(ms); });

let saved: ReturnType<typeof Dimensions.get>;
beforeAll(() => {
    saved = Dimensions.get('window');
    Dimensions.set({ window: { ...saved, width: 390, height: 844, fontScale: 1 } });
});
afterAll(() => Dimensions.set({ window: saved }));
beforeEach(() => {
    jest.useFakeTimers();
    answer.mockClear();
    mockEntered = true;
});
afterEach(() => jest.useRealTimers());

describeNative('a touch the busy app hears of late', () => {
    it.each([
        ['after the wait ran out', true],
        ['before it', false],
    ])('answers nothing when it was made during the wait and comes %s, and the next one counts', async (_when, timerFirst) => {
        await mount();
        const shown = performance.now();
        if (timerFirst) await pass(1000);
        await touch('perm-allow', shown + 150);
        if (!timerFirst) await pass(1000);
        expect(answer).not.toHaveBeenCalled();
        expect(readFirst()).toBeTruthy();
        await touch('perm-allow', performance.now());
        expect(answer).toHaveBeenCalledTimes(1);
        expect(answer).toHaveBeenCalledWith('once');
    });

    it('answers nothing for a finger that came down during the wait, slid off the button and back; one that came down after it does', async () => {
        await mount();
        const shown = performance.now();
        await pass(1000);
        await slide('perm-allow', shown + 150);
        expect(answer).not.toHaveBeenCalled();
        expect(readFirst()).toBeTruthy();
        await pass(200);
        await slide('perm-allow', performance.now() - 100);
        expect(answer.mock.calls).toEqual([['once']]);
    });

    it('goes by the finger on the button, whenever another came down', async () => {
        await mount();
        const shown = performance.now();
        await pass(1000);
        await slide('perm-allow', performance.now() - 100, shown + 10);
        expect(answer.mock.calls).toEqual([['once']]);
    });

    it('answers nothing but Deny while the card fades in', async () => {
        mockEntered = false;
        await mount();
        await pass(2000);
        await touch('perm-allow', performance.now());
        expect(answer).not.toHaveBeenCalled();
        expect(readFirst()).toBeTruthy();
        await touch('perm-deny', performance.now());
        expect(answer.mock.calls).toEqual([['deny']]);
    });

    it('says to read it first for a touch without a time, and takes the next', async () => {
        await mount();
        await pass(1000);
        await touch('perm-allow');
        expect(answer).not.toHaveBeenCalled();
        expect(readFirst()).toBeTruthy();
        await pass(UNTIMED_GAP_MS);
        await touch('perm-allow');
        expect(answer).toHaveBeenCalledWith('once');
    });

    it('still denies, whatever the touch says', async () => {
        await mount();
        await pass(APPROVAL_ARM_MS);
        await touch('perm-deny');
        expect(answer).toHaveBeenCalledWith('deny');
    });
});
