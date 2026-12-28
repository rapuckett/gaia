// Copyright(C) 2026 Advanced Micro Devices, Inc. All rights reserved.
// SPDX-License-Identifier: MIT

import { act, renderHook } from '@testing-library/react';
import { useLayoutEffect } from 'react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { APPROVAL_ARM_CAP_MS, APPROVAL_ARM_MS } from '../../utils/permissionPrompts.core';
import { HELD_BACK_MS, useApprovalArming } from '../useApprovalArming';

const frames = vi.hoisted(() => ({ held: false, waiting: [] as Array<() => void> }));
vi.mock('../../utils/drawnFrame', () => ({
    onDrawnFrame: (drawn: () => void) => {
        if (!frames.held) {
            drawn();
            return () => {};
        }
        frames.waiting.push(drawn);
        return () => { frames.waiting = frames.waiting.filter((it) => it !== drawn); };
    },
}));

type Decision = 'allow' | 'deny';
const wait = (ms: number) => act(() => { vi.advanceTimersByTime(ms); });
const draw = () => act(() => { frames.waiting.splice(0).forEach((drawn) => drawn()); });
/** The pointer comes down; `at` is the press's own time. */
const down = (at = performance.now(), pointerId?: number) => act(() => {
    const press = new MouseEvent('pointerdown', { bubbles: true });
    Object.defineProperty(press, 'timeStamp', { value: at });
    if (pointerId !== undefined) Object.defineProperty(press, 'pointerId', { value: pointerId });
    document.body.dispatchEvent(press);
});
const mount = () => {
    const { result } = renderHook(() => useApprovalArming<Decision>(() => null, () => []));
    const click = (decision: Decision = 'allow', e: { detail: number; byKey?: boolean; nativeEvent?: object } = { detail: 1 }) => {
        let counted = false;
        act(() => { counted = result.current.accepts(e, decision); });
        return counted;
    };
    return { result, click };
};

beforeEach(() => {
    vi.useFakeTimers();
    // Some time after the page opened.
    vi.advanceTimersByTime(5000);
    frames.held = false;
    frames.waiting = [];
});
afterEach(() => vi.useRealTimers());

describe('the press behind an allow', () => {
    it('counts when it began after the wait', () => {
        const { click } = mount();
        wait(APPROVAL_ARM_MS);
        down();
        expect(click()).toBe(true);
    });

    it('does not when it was held across the end of the wait, which the caption says; the next one does', () => {
        const { result, click } = mount();
        wait(150);
        down();
        wait(450);
        expect(result.current.armed).toBe(true);
        expect(click()).toBe(false);
        expect(result.current.waitShown).toBe(true);
        expect(result.current.early).toBeNull();
        down();
        expect(click()).toBe(true);
        wait(HELD_BACK_MS);
        expect(result.current.waitShown).toBe(false);
    });

    it('goes by its own time, however late a busy window hears of it', () => {
        const { click } = mount();
        const shown = performance.now();
        wait(1000);
        down(shown + 150);
        expect(click()).toBe(false);
        down(shown + APPROVAL_ARM_MS);
        expect(click()).toBe(true);
    });

    it('does not when the wait began again in between', () => {
        const { result, click } = mount();
        wait(APPROVAL_ARM_MS);
        down();
        act(() => result.current.rearm());
        wait(APPROVAL_ARM_MS);
        expect(click()).toBe(false);
    });

    it('goes by the order it came in when its time is not this page\'s', () => {
        const { click } = mount();
        down(0);
        wait(APPROVAL_ARM_MS);
        expect(click()).toBe(false);
        down(performance.now() + 60_000);
        expect(click()).toBe(true);
    });

    it('is forgotten once it ended elsewhere', () => {
        const { click } = mount();
        down();
        act(() => { document.body.dispatchEvent(new MouseEvent('click', { bubbles: true })); });
        wait(APPROVAL_ARM_MS);
        expect(click()).toBe(true);
    });

    it('is not needed by the keyboard or a screen reader', () => {
        const { click } = mount();
        down();
        expect(click('allow', { detail: 0 })).toBe(true);
        // One held to the wait, as after something over the card went away.
        expect(click('allow', { detail: 1, byKey: true })).toBe(false);
        down();
        wait(APPROVAL_ARM_MS);
        expect(click('allow', { detail: 1, byKey: true })).toBe(true);
    });

    it('that began before the card did is early', () => {
        const { click } = mount();
        const shown = performance.now();
        wait(APPROVAL_ARM_MS);
        down(shown - 50);
        expect(click()).toBe(false);
    });

    it('is told from another pointer\'s', () => {
        const { click } = mount();
        const by = (pointerId: number) => ({ detail: 1, nativeEvent: { pointerId } });
        wait(150);
        down(performance.now(), 1);
        wait(APPROVAL_ARM_MS);
        down(performance.now(), 2);
        expect(click('allow', by(1))).toBe(false);
        expect(click('allow', by(2))).toBe(true);
        // One that came down before the card did was never heard of; a click no pointer made says -1.
        expect(click('allow', by(3))).toBe(false);
        expect(click('allow', by(-1))).toBe(true);
    });

    it('is heard from the moment the card is there', () => {
        const { result } = renderHook(() => {
            const arming = useApprovalArming<Decision>(() => null, () => []);
            useLayoutEffect(() => {
                document.body.dispatchEvent(new MouseEvent('pointerdown', { bubbles: true }));
            }, []);
            return arming;
        });
        wait(APPROVAL_ARM_MS);
        let counted = true;
        act(() => { counted = result.current.accepts({ detail: 1 }, 'allow'); });
        expect(counted).toBe(false);
    });

    it('changes nothing for Deny', () => {
        const { click } = mount();
        down();
        wait(APPROVAL_ARM_MS);
        expect(click('deny')).toBe(true);
    });
});

describe('the wait', () => {
    beforeEach(() => { frames.held = true; });

    it('of an allow counts from the first drawn frame, and of Deny from the commit', () => {
        const { result, click } = mount();
        wait(300);
        draw();
        wait(APPROVAL_ARM_MS - 300);
        expect(click('deny')).toBe(true);
        expect(click()).toBe(false);
        wait(299);
        expect(result.current.armed).toBe(false);
        wait(1);
        expect(click()).toBe(true);
    });

    it('of an allow counts from the cap where no frame is drawn', () => {
        const { result } = mount();
        wait(APPROVAL_ARM_CAP_MS + APPROVAL_ARM_MS - 1);
        expect(result.current.armed).toBe(false);
        wait(1);
        expect(result.current.armed).toBe(true);
    });

    it('of an allow the cap let through starts over at the first frame, and until then only a key may answer', () => {
        const { result, click } = mount();
        wait(APPROVAL_ARM_CAP_MS + APPROVAL_ARM_MS + 700);
        expect(result.current.armed).toBe(true);
        down();
        expect(click()).toBe(false);
        expect(click('allow', { detail: 1, byKey: true })).toBe(true);
        draw();
        expect(result.current.armed).toBe(false);
        expect(click('deny')).toBe(true);
        wait(APPROVAL_ARM_MS - 1);
        expect(result.current.armed).toBe(false);
        wait(1);
        down();
        expect(click()).toBe(true);
    });

    it('of an allow starts over when the window is hidden, and is whole again once it shows', () => {
        frames.held = false;
        const { result, click } = mount();
        wait(APPROVAL_ARM_MS);
        expect(result.current.armed).toBe(true);
        frames.held = true;
        act(() => { document.dispatchEvent(new Event('visibilitychange')); });
        expect(result.current.armed).toBe(false);
        expect(click('deny')).toBe(true);
        wait(5000);
        // The click that brings the window back may come before the page hears that it shows.
        down();
        expect(click()).toBe(false);
        act(() => { document.dispatchEvent(new Event('visibilitychange')); });
        expect(result.current.armed).toBe(false);
        draw();
        wait(APPROVAL_ARM_MS - 1);
        expect(result.current.armed).toBe(false);
        wait(1);
        down();
        expect(click()).toBe(true);
    });

    it('is whole from that frame though the buttons moved as it was drawn', () => {
        const { result } = mount();
        wait(900);
        act(() => result.current.rearm());
        draw();
        wait(APPROVAL_ARM_MS - 1);
        expect(result.current.armed).toBe(false);
        wait(1);
        expect(result.current.armed).toBe(true);
    });
});
