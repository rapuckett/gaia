// Copyright(C) 2026 Advanced Micro Devices, Inc. All rights reserved.
// SPDX-License-Identifier: MIT

import { act, renderHook } from '@testing-library/react-native';
import { useMemo } from 'react';

import { MAX_REST_MS, useThrottledText } from './useStreamingText';

const EVERY_MS = 80;

beforeEach(() => jest.useFakeTimers());
afterEach(() => jest.useRealTimers());

/** Streams a piece every 10 ms for `forMs`; each new text takes `cost` ms to draw. Returns when each drawing began and ended. */
async function stream(cost: number, forMs: number) {
    const draws: { from: number; to: number }[] = [];
    const hook = await renderHook(
        ({ text, streaming }: { text: string; streaming: boolean }) => {
            const shown = useThrottledText(text, streaming, EVERY_MS);
            useMemo(() => {
                if (shown === '') return;
                const from = Date.now();
                // The clock moves, and no timer runs meanwhile: the app is busy.
                jest.setSystemTime(from + cost);
                draws.push({ from, to: from + cost });
            }, [shown]);
            return shown;
        },
        { initialProps: { text: '', streaming: true } },
    );
    const start = Date.now();
    let text = '';
    while (Date.now() - start < forMs) {
        text += 'x';
        await hook.rerender({ text, streaming: true });
        await act(async () => jest.advanceTimersByTime(10));
    }
    return { draws, hook, text };
}

describe('the text of a streaming answer', () => {
    it('is drawn steadily while pieces keep coming faster than the interval', async () => {
        const { draws, hook } = await stream(0, 1000);
        expect(draws.length).toBeGreaterThanOrEqual(1000 / EVERY_MS - 3);
        await hook.unmount();
    });

    it('is drawn even when the next piece is always already waiting its turn', async () => {
        const hook = await renderHook(({ text }: { text: string }) => useThrottledText(text, true, EVERY_MS), { initialProps: { text: '' } });
        for (let i = 1; i <= 5; i++) {
            // The next piece's task is in line before this piece is drawn.
            setTimeout(() => undefined, 0);
            await hook.rerender({ text: 'x'.repeat(i) });
            await act(async () => jest.advanceTimersToNextTimer());
        }
        expect(hook.result.current).not.toBe('');
        await hook.unmount();
    });

    it.each([60, 300, 1500])('rests at least as long as its last drawing took (%i ms), and still moves on', async (cost) => {
        const { draws, hook } = await stream(cost, cost * 12);
        expect(draws.length).toBeGreaterThanOrEqual(3);
        for (let i = 1; i < draws.length; i++) expect(draws[i].from - draws[i - 1].to).toBeGreaterThanOrEqual(cost);
        await hook.unmount();
    });

    it.each([
        ['forward', 'during', 3_600_000],
        ['forward', 'after', 3_600_000],
        ['back', 'during', -3_600_000],
        ['back', 'after', -3_600_000],
    ])('still moves on when the clock jumps %s %s a drawing', async (_way, when, jump) => {
        let drawings = 0;
        const hook = await renderHook(
            ({ text }: { text: string }) => {
                const shown = useThrottledText(text, true, EVERY_MS);
                useMemo(() => {
                    if (shown === '') return;
                    drawings += 1;
                    if (drawings === 2 && when === 'during') jest.setSystemTime(Date.now() + jump);
                }, [shown]);
            },
            { initialProps: { text: '' } },
        );
        let text = '';
        let jumped = false;
        for (let at = 0; at < MAX_REST_MS + 1000; at += 10) {
            await hook.rerender({ text: (text += 'x') });
            await act(async () => jest.advanceTimersByTime(10));
            if (!jumped && drawings === 2 && when === 'after') {
                jumped = true;
                jest.setSystemTime(Date.now() + jump);
            }
        }
        expect(drawings).toBeGreaterThan(5);
        await hook.unmount();
    });

    it('is whole as soon as the answer ends', async () => {
        const { hook, text } = await stream(300, 1000);
        await hook.rerender({ text: `${text} end`, streaming: false });
        expect(hook.result.current).toBe(`${text} end`);
        await hook.unmount();
    });
});
