// Copyright(C) 2026 Advanced Micro Devices, Inc. All rights reserved.
// SPDX-License-Identifier: MIT

import { act, useEffect } from 'react';
import { createRoot } from 'test-renderer';

import { APPROVAL_ARM_CAP_MS, APPROVAL_ARM_MS } from '@webui/utils/permissionPrompts.core';

import { CONTENT_ARM_MS, DENY_RETAKE_MS, UNTIMED_GAP_MS, useApprovalArm, type ApprovalArm, type Measurable } from './useApprovalArm';

(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;

jest.mock('react-native-reanimated', () => ({
    useAnimatedStyle: () => ({}),
    useSharedValue: (value: unknown) => jest.requireActual<typeof import('react')>('react').useRef({ value, set() {} }).current,
    withSequence: (value: unknown) => value,
    withTiming: (value: unknown) => value,
}));

// Drawn at once unless a test holds the frame back.
const mockFrames = { held: false, waiting: [] as (() => void)[] };
jest.mock('@/platform/drawnFrame', () => ({
    onDrawnFrame: (drawn: () => void) => {
        if (!mockFrames.held) {
            drawn();
            return () => {};
        }
        mockFrames.waiting.push(drawn);
        return () => void (mockFrames.waiting = mockFrames.waiting.filter((it) => it !== drawn));
    },
}));
const draw = () => act(() => mockFrames.waiting.splice(0).forEach((drawn) => drawn()));

const seen: { arm?: ApprovalArm } = {};
function Probe({ arriving }: { arriving?: boolean }) {
    const value = useApprovalArm({ arriving });
    useEffect(() => {
        seen.arm = value;
    });
    return null;
}
const arm = () => seen.arm!;

const box = (top: number, height = 48): { current: Measurable } => ({ current: { measureInWindow: (cb) => cb(10, top, 300, height) } });

beforeEach(() => {
    jest.useFakeTimers();
    mockFrames.held = false;
    mockFrames.waiting = [];
});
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

const pass = (ms: number) => act(() => jest.advanceTimersByTime(ms));
const mountProbe = async () => {
    const r = createRoot();
    await act(async () => r.render(<Probe />));
    return r;
};

describe("an allow's wait starts at the first drawn frame", () => {
    beforeEach(() => (mockFrames.held = true));

    it('and is whole from there, while Deny counts from the commit', async () => {
        await mountProbe();
        pass(300);
        expect(arm().denyArmed()).toBe(false);
        draw();
        pass(APPROVAL_ARM_MS - 300);
        expect(arm().denyArmed()).toBe(true);
        expect(arm().armed()).toBe(false);
        pass(299);
        expect(arm().armed()).toBe(false);
        pass(1);
        expect(arm().armed()).toBe(true);
    });

    it('or at the cap, where no frame is ever reported', async () => {
        await mountProbe();
        pass(APPROVAL_ARM_CAP_MS + APPROVAL_ARM_MS - 1);
        expect(arm().armed()).toBe(false);
        pass(1);
        expect(arm().armed()).toBe(true);
    });

    it.each([200, APPROVAL_ARM_MS + 700])('and starts over at a first frame %i ms after the cap, an allow already open included', async (late) => {
        await mountProbe();
        pass(APPROVAL_ARM_CAP_MS + late);
        const open = late > APPROVAL_ARM_MS;
        expect(arm().armed()).toBe(open);
        const held = arm().pressBegan(performance.now());
        const frame = [...mockFrames.waiting];
        const tell = () => act(() => frame.forEach((drawn) => drawn()));
        tell();
        expect(arm().armed()).toBe(false);
        expect(arm().ready).toBe(false);
        expect(arm().denyArmed()).toBe(true);
        pass(APPROVAL_ARM_MS - 1);
        expect(arm().armed()).toBe(false);
        pass(1);
        expect(arm().armed()).toBe(true);
        // A finger that came down before that frame answers nothing after it.
        expect(held > 0).toBe(open);
        expect(held).not.toBe(arm().turn());
        // Once drawn, no later report closes it.
        tell();
        expect(arm().armed()).toBe(true);
    });

    it('drops the frame it waited for when the card goes', async () => {
        const r = await mountProbe();
        await act(async () => r.unmount());
        expect(mockFrames.waiting).toEqual([]);
    });
});

describe('while the buttons arrive', () => {
    it("no allow's wait runs, and Deny's does", async () => {
        const r = createRoot();
        await act(async () => r.render(<Probe arriving />));
        pass(APPROVAL_ARM_MS);
        expect(arm().denyArmed()).toBe(true);
        pass(2000);
        expect(arm().armed()).toBe(false);
        act(() => arm().rearm());
        pass(2000);
        expect(arm().armed()).toBe(false);
        await act(async () => r.render(<Probe arriving={false} />));
        expect(arm().denyArmed()).toBe(true);
        pass(APPROVAL_ARM_MS - 1);
        expect(arm().armed()).toBe(false);
        pass(1);
        expect(arm().armed()).toBe(true);
        expect(arm().ready).toBe(true);
        await act(async () => r.render(<Probe arriving />));
        expect(arm().armed()).toBe(false);
        expect(arm().ready).toBe(false);
        expect(arm().denyArmed()).toBe(true);
        await act(async () => r.render(<Probe arriving={false} />));
        expect(arm().ready).toBe(false);
        pass(APPROVAL_ARM_MS);
        expect(arm().ready).toBe(true);
    });

    it("and arriving halfway through Deny's wait doesn't start that over", async () => {
        const r = createRoot();
        await act(async () => r.render(<Probe arriving />));
        pass(300);
        await act(async () => r.render(<Probe arriving={false} />));
        pass(APPROVAL_ARM_MS - 300);
        expect(arm().denyArmed()).toBe(true);
        expect(arm().armed()).toBe(false);
        pass(300);
        expect(arm().armed()).toBe(true);
    });
});

describe('a press counts by when the finger came down', () => {
    const counts = (at?: number) => {
        const turn = arm().pressBegan(at);
        return turn !== 0 && turn === arm().turn();
    };

    it('after the wait, never before its end, however late the app hears of it', async () => {
        await mountProbe();
        const shown = performance.now();
        pass(600);
        expect(arm().armed()).toBe(true);
        expect(counts(shown + 150)).toBe(false);
        expect(counts(shown + APPROVAL_ARM_MS - 1)).toBe(false);
        expect(counts(shown + APPROVAL_ARM_MS)).toBe(true);
    });

    it('not when it came down before the card appeared, however many do; the first one after the wait counts', async () => {
        jest.advanceTimersByTime(10_000);
        const before = performance.now() - 300;
        await mountProbe();
        pass(600);
        for (const at of [before, before + 100, before + 200]) {
            expect(counts(at)).toBe(false);
            pass(UNTIMED_GAP_MS + 50);
        }
        expect(counts(performance.now())).toBe(true);
    });

    it.each([0, 100, 1000, 3000, 4999, 5001, 20_000])('a clock %i ms behind opens an allow within that time and two taps more', async (behind) => {
        jest.advanceTimersByTime(100_000);
        await mountProbe();
        pass(600);
        const waited = performance.now();
        let taps = 0;
        while (!counts(performance.now() - behind) && taps < 100) {
            pass(300);
            taps += 1;
        }
        expect(performance.now() - waited).toBeLessThanOrEqual(Math.min(behind, 5000) + 600);
    });

    it('measures the wait by its due time, not by when a busy app got to it', async () => {
        await mountProbe();
        const shown = performance.now();
        pass(APPROVAL_ARM_MS);
        pass(200);
        expect(counts(shown + APPROVAL_ARM_MS + 1)).toBe(true);
    });

    it('and not in a wait that began since', async () => {
        await mountProbe();
        pass(600);
        const turn = arm().pressBegan(performance.now());
        expect(turn).toBe(arm().turn());
        act(() => arm().rearm());
        pass(APPROVAL_ARM_MS);
        expect(turn).not.toBe(arm().turn());
    });

    const clocks: [string, () => number | undefined][] = [
        ['no time', () => undefined],
        ['not a number', () => NaN],
        ['zero', () => 0],
        ['the time of day', () => 1_800_000_000_000 + performance.now()],
        ['a clock far ahead', () => performance.now() + 60_000],
        ['a clock far behind', () => performance.now() - 60_000],
        ['seconds', () => performance.now() / 1000],
    ];
    it.each(clocks)('on a phone whose touches say %s, one tap is refused and the next counts', async (_name, clock) => {
        jest.advanceTimersByTime(100_000);
        await mountProbe();
        pass(600);
        expect(counts(clock())).toBe(false);
        pass(UNTIMED_GAP_MS);
        expect(counts(clock())).toBe(true);
        // Also after the card moved: the phone is known for it by then.
        act(() => arm().rearm());
        expect(counts(clock())).toBe(false);
        pass(APPROVAL_ARM_MS);
        expect(counts(clock())).toBe(false);
        pass(UNTIMED_GAP_MS);
        expect(counts(clock())).toBe(true);
    });

    it('a clock that stands still, or runs a little behind, never locks an allow', async () => {
        for (const clock of [() => 100_100, () => performance.now() - 300]) {
            jest.setSystemTime(0);
            const from = performance.now();
            jest.advanceTimersByTime(Math.max(0, 100_000 - from));
            const r = await mountProbe();
            pass(600);
            let taps = 1;
            while (!counts(clock()) && taps < 10) {
                pass(300);
                taps += 1;
            }
            expect(taps).toBeLessThanOrEqual(3);
            await act(async () => r.unmount());
        }
    });

    it('a clock half a minute behind costs one tap on a card whose wait began again long after it appeared', async () => {
        await mountProbe();
        pass(60_000);
        act(() => arm().rearm());
        pass(APPROVAL_ARM_MS);
        expect(counts(performance.now() - 30_000)).toBe(false);
        pass(UNTIMED_GAP_MS);
        expect(counts(performance.now() - 30_000)).toBe(true);
    });

    it('two taps of unknown time that arrive together are both refused', async () => {
        await mountProbe();
        pass(600);
        expect(counts(undefined)).toBe(false);
        expect(counts(undefined)).toBe(false);
        pass(UNTIMED_GAP_MS);
        expect(counts(undefined)).toBe(true);
    });
});
