// Copyright(C) 2026 Advanced Micro Devices, Inc. All rights reserved.
// SPDX-License-Identifier: MIT

import { act, useEffect } from 'react';
import { createRoot } from 'test-renderer';

import { APPROVAL_ARM_CAP_MS, APPROVAL_ARM_MS } from '@webui/utils/permissionPrompts.core';

import { CONTENT_ARM_MS, DENY_RETAKE_MS, useApprovalArm, type ApprovalArm, type Measurable } from './useApprovalArm';

(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;

jest.mock('react-native-reanimated', () => ({
    useAnimatedStyle: () => ({}),
    useSharedValue: (value: unknown) => jest.requireActual<typeof import('react')>('react').useRef({ value, set() {} }).current,
    withSequence: (value: unknown) => value,
    withTiming: (value: unknown) => value,
}));

const seen: { arm?: ApprovalArm } = {};
function Probe() {
    const value = useApprovalArm();
    useEffect(() => {
        seen.arm = value;
    });
    return null;
}
const arm = () => seen.arm!;

const box = (top: number, height = 48): { current: Measurable } => ({ current: { measureInWindow: (cb) => cb(10, top, 300, height) } });

beforeEach(() => jest.useFakeTimers());
afterEach(() => jest.useRealTimers());

describe('useApprovalArm buttonsLaidOut', () => {
    it('restarts the wait only when the buttons moved', async () => {
        const r = createRoot();
        await act(async () => r.render(<Probe />));
        act(() => jest.advanceTimersByTime(APPROVAL_ARM_MS));
        expect(arm().armed()).toBe(true);
        act(() => arm().buttonsLaidOut('card', box(500)));
        act(() => arm().buttonsLaidOut('card', box(500.4)));
        expect(arm().armed()).toBe(true);
        act(() => arm().buttonsLaidOut('card', box(430)));
        expect(arm().armed()).toBe(false);
        act(() => jest.advanceTimersByTime(APPROVAL_ARM_MS));
        expect(arm().armed()).toBe(true);
    });
});

describe('useApprovalArm cap', () => {
    it('counts a Deny made after its wait though the busy app has not run its timers yet, and moves do not undo it', async () => {
        const r = createRoot();
        await act(async () => r.render(<Probe />));
        expect(arm().denyArmed()).toBe(false);
        jest.setSystemTime(Date.now() + APPROVAL_ARM_MS);
        expect(arm().denyArmed()).toBe(true);
        expect(arm().armed()).toBe(false);
        act(() => arm().rearm());
        expect(arm().denyArmed()).toBe(true);
    });

    it('gives Allow the full wait after the last move, and Deny the cap, while the card keeps moving', async () => {
        const r = createRoot();
        await act(async () => r.render(<Probe />));
        for (let i = 0; i < 3; i++) {
            act(() => jest.advanceTimersByTime(APPROVAL_ARM_MS - 100));
            act(() => arm().rearm());
        }
        expect(arm().denyArmed()).toBe(false);
        act(() => jest.advanceTimersByTime(APPROVAL_ARM_CAP_MS - 3 * (APPROVAL_ARM_MS - 100)));
        expect(arm().denyArmed()).toBe(true);
        expect(arm().armed()).toBe(false);
        act(() => jest.advanceTimersByTime(APPROVAL_ARM_MS));
        expect(arm().armed()).toBe(true);
    });

    const moves: [string, (i: number) => void][] = [
        ['the card', () => arm().rearm()],
        ['Deny', () => arm().rearmDeny()],
        ["Deny's own box", (i) => arm().buttonsLaidOut('bar', box(i % 2 ? 400 : 300))],
    ];
    it.each(moves)('never holds Deny past the cap, however long %s moves', async (_name, move) => {
        const r = createRoot();
        await act(async () => r.render(<Probe />));
        act(() => jest.advanceTimersByTime(APPROVAL_ARM_MS));
        let i = 0;
        act(() => move(i++));
        act(() => move(i++));
        expect(arm().denyArmed()).toBe(false);
        for (let at = 0; at < APPROVAL_ARM_CAP_MS; at += 100) {
            act(() => jest.advanceTimersByTime(100));
            if (at + 100 < APPROVAL_ARM_CAP_MS) act(() => move(i++));
        }
        for (let n = 0; n < 20; n++) {
            expect(arm().denyArmed()).toBe(true);
            act(() => move(i++));
            act(() => jest.advanceTimersByTime(100));
        }
        expect(arm().denyArmed()).toBe(true);
        expect(arm().armed()).toBe(false);
        // Once it has sat still, a single move makes Deny wait again.
        act(() => jest.advanceTimersByTime(APPROVAL_ARM_MS));
        expect(arm().armed()).toBe(true);
        act(() => arm().rearmDeny());
        expect(arm().denyArmed()).toBe(false);
    });

    it('does not take Deny back again within a second, so slow moves leave it open', async () => {
        const r = createRoot();
        await act(async () => r.render(<Probe />));
        act(() => jest.advanceTimersByTime(APPROVAL_ARM_MS));
        act(() => arm().rearmDeny());
        expect(arm().denyArmed()).toBe(false);
        act(() => jest.advanceTimersByTime(450));
        // Moves every 450 ms: taken back at most once a second.
        let open = 0;
        for (let i = 0; i < 20; i++) {
            act(() => arm().rearmDeny());
            act(() => jest.advanceTimersByTime(225));
            open += arm().denyArmed() ? 1 : 0;
            act(() => jest.advanceTimersByTime(225));
            open += arm().denyArmed() ? 1 : 0;
        }
        expect(open).toBeGreaterThanOrEqual(30);
        // Left alone, one move makes it wait again.
        act(() => jest.advanceTimersByTime(DENY_RETAKE_MS));
        act(() => arm().rearmDeny());
        expect(arm().denyArmed()).toBe(false);
    });

    it('holds an allow longer after new content, and Deny no longer than after a move', async () => {
        const r = createRoot();
        await act(async () => r.render(<Probe />));
        act(() => jest.advanceTimersByTime(APPROVAL_ARM_MS));
        act(() => arm().rearmContent());
        act(() => jest.advanceTimersByTime(APPROVAL_ARM_MS));
        expect(arm().denyArmed()).toBe(true);
        expect(arm().armed()).toBe(false);
        // A relayout from the new content doesn't cut the wait short.
        act(() => arm().rearm());
        act(() => jest.advanceTimersByTime(CONTENT_ARM_MS - APPROVAL_ARM_MS - 1));
        expect(arm().armed()).toBe(false);
        act(() => jest.advanceTimersByTime(1));
        expect(arm().armed()).toBe(true);
    });

    it('waits the full wait again after a move once armed', async () => {
        const r = createRoot();
        await act(async () => r.render(<Probe />));
        act(() => jest.advanceTimersByTime(APPROVAL_ARM_CAP_MS));
        act(() => arm().buttonsLaidOut('c', box(500)));
        act(() => arm().buttonsLaidOut('c', box(400)));
        expect(arm().armed()).toBe(false);
        act(() => jest.advanceTimersByTime(APPROVAL_ARM_MS - 1));
        expect(arm().armed()).toBe(false);
        act(() => jest.advanceTimersByTime(1));
        expect(arm().armed()).toBe(true);
    });

    it('ignores a move of 4 px or less', async () => {
        const r = createRoot();
        await act(async () => r.render(<Probe />));
        act(() => jest.advanceTimersByTime(APPROVAL_ARM_MS));
        act(() => arm().buttonsLaidOut('c', box(500)));
        act(() => arm().buttonsLaidOut('c', box(504)));
        expect(arm().armed()).toBe(true);
    });
});

describe('useApprovalArm when Deny moves before Allow is ready', () => {
    function Held() {
        const value = useApprovalArm({ hold: true });
        useEffect(() => {
            seen.arm = value;
        });
        return null;
    }
    const mountHeld = async () => {
        const r = createRoot();
        await act(async () => r.render(<Held />));
        act(() => jest.advanceTimersByTime(APPROVAL_ARM_CAP_MS));
        expect(arm().denyArmed()).toBe(true);
        expect(arm().armed()).toBe(false);
    };

    it('starts Deny over, and opens it again within the cap', async () => {
        await mountHeld();
        act(() => arm().rearmDeny());
        expect(arm().denyArmed()).toBe(false);
        act(() => jest.advanceTimersByTime(APPROVAL_ARM_MS));
        expect(arm().denyArmed()).toBe(true);
    });

    it('starts Deny over when its own box moved', async () => {
        await mountHeld();
        act(() => arm().buttonsLaidOut('bar', box(400)));
        act(() => arm().buttonsLaidOut('bar', box(300)));
        expect(arm().denyArmed()).toBe(false);
        act(() => jest.advanceTimersByTime(APPROVAL_ARM_CAP_MS));
        expect(arm().denyArmed()).toBe(true);
    });

    it('leaves it live when only something else moved', async () => {
        await mountHeld();
        act(() => arm().rearm());
        act(() => arm().buttonsLaidOut('page', box(400)));
        act(() => arm().buttonsLaidOut('page', box(300)));
        expect(arm().denyArmed()).toBe(true);
    });
});
