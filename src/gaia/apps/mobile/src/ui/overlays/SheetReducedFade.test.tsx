// Copyright(C) 2026 Advanced Micro Devices, Inc. All rights reserved.
// SPDX-License-Identifier: MIT

import { act, useEffect, type ReactNode } from 'react';
import { Dimensions, Platform } from 'react-native';
import { SafeAreaProvider } from 'react-native-safe-area-context';
import { createRoot as createTestRoot } from 'test-renderer';

import { ThemeProvider } from '../theme/ThemeProvider';
import { motion } from '../tokens/generated';
import { Sheet } from './Sheet';
import { ARRIVED_MARGIN_MS, SheetHost, useSheetArrived } from './SheetHost';
import { sheetStore } from './sheetStore';

interface Timing { to: number; duration: number; reduceMotion: unknown; done?: (finished: boolean) => void }
let mockTimings: Timing[] = [];
let mockValues: { value: number }[] = [];
let mockStyles: (() => Record<string, unknown>)[] = [];
jest.mock('react-native-reanimated', () => {
    // eslint-disable-next-line @typescript-eslint/no-require-imports
    const { View } = require('react-native');
    return {
        __esModule: true,
        default: { View },
        Easing: { bezier: () => undefined },
        ReduceMotion: { Never: 'never' },
        runOnJS: (fn: unknown) => fn,
        useAnimatedStyle: (updater: () => Record<string, unknown>) => (mockStyles.push(updater), {}),
        useReducedMotion: () => true,
        // Stable across renders, as the real one is.
        useSharedValue: (value: number) => {
            // eslint-disable-next-line @typescript-eslint/no-require-imports
            const held = require('react').useRef(null as null | { value: number });
            if (!held.current) {
                held.current = { value };
                mockValues.push(held.current);
            }
            return held.current;
        },
        withTiming: (to: number, config: { duration: number; reduceMotion: unknown }, done?: (finished: boolean) => void) => {
            mockTimings.push({ to, duration: config.duration, reduceMotion: config.reduceMotion, done });
            return to;
        },
    };
});

(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;

const { Fast } = motion.duration;
let told: boolean[] = [];
let waitStartedAt: number | undefined;
/** Milliseconds the test has let pass so far. */
let elapsed = 0;
/** Stands in for an approval card, whose wait before Allow starts once its sheet has arrived. */
function Wait() {
    const arrived = useSheetArrived();
    useEffect(() => {
        told.push(arrived);
        if (arrived) waitStartedAt = elapsed;
    }, [arrived]);
    return null;
}

interface Root { render(tree: ReactNode): void; unmount(): void }
let root: Root;
const show = (open: boolean) =>
    act(async () =>
        root.render(
            <SafeAreaProvider initialMetrics={{ frame: { x: 0, y: 0, width: 390, height: 800 }, insets: { top: 0, left: 0, right: 0, bottom: 0 } }}>
                <ThemeProvider>
                    <SheetHost>
                        <Sheet open={open} onClose={() => undefined}>
                            <Wait />
                        </Sheet>
                    </SheetHost>
                </ThemeProvider>
            </SafeAreaProvider>,
        ),
    );
const pass = async (ms: number) => {
    for (let i = 0; i < ms; i += 1) {
        await act(async () => { jest.advanceTimersByTime(1); });
        elapsed += 1;
    }
};
const progressTiming = () => mockTimings.filter((t) => t.done).at(-1)!;
/** The panel's style now, from the last render (the scrim's updater comes first). */
const panel = () => mockStyles.at(-1)!();
const scrim = () => mockStyles.at(-2)!();

beforeEach(() => {
    jest.useFakeTimers();
    sheetStore.reset();
    mockTimings = [];
    mockValues = [];
    mockStyles = [];
    told = [];
    waitStartedAt = undefined;
    elapsed = 0;
    if (Platform.OS === 'web') {
        (globalThis as { ResizeObserver?: unknown }).ResizeObserver = class { observe() {} unobserve() {} disconnect() {} };
        // eslint-disable-next-line @typescript-eslint/no-require-imports
        root = (require('react-dom/client') as { createRoot(node: Element): Root }).createRoot(document.createElement('div'));
    } else root = createTestRoot();
});
afterEach(async () => {
    await act(async () => root.unmount());
    jest.restoreAllMocks();
    jest.useRealTimers();
});

// Native only: the web project can't set the window's width.
const describeNative = Platform.OS === 'web' ? describe.skip : describe;

describeNative.each([['bottom sheet', 390], ['wide panel', 700]])('under Reduce Motion, a %s', (_name, width) => {
    const window = Dimensions.get('window');
    const device = Dimensions.get('screen');
    beforeEach(() => act(async () => Dimensions.set({ window: { ...window, width }, screen: { ...device, width } })));
    afterEach(() => act(async () => Dimensions.set({ window, screen: device })));

    it('fades in over the fast duration and moves nowhere', async () => {
        await show(true);
        expect(progressTiming()).toMatchObject({ to: 1, duration: Fast, reduceMotion: 'never' });
        // Only the finger moves a bottom sheet; opening never offsets it by its height.
        expect(panel()).toEqual(width < 600 ? { opacity: 1, transform: [{ translateY: 0 }] } : { opacity: 1 });
        mockValues[0]!.value = 0.25;
        expect(panel()).toEqual(width < 600 ? { opacity: 0.25, transform: [{ translateY: 0 }] } : { opacity: 0.25 });
        expect(scrim()).toEqual({ opacity: 0.25 * mockValues[2]!.value });
    });

    it('follows a finger dragging down, still in direct manipulation', async () => {
        await show(true);
        mockValues[1]!.value = 80;
        expect(panel()).toEqual(width < 600 ? { opacity: 1, transform: [{ translateY: 80 }] } : { opacity: 1 });
    });

    it('fades out the same way, and is gone from the store only after it', async () => {
        const finished = jest.spyOn(sheetStore, 'finished');
        await show(true);
        await show(false);
        expect(progressTiming()).toMatchObject({ to: 0, duration: Fast, reduceMotion: 'never' });
        expect(panel()).not.toHaveProperty('transform.0.scale');
        expect(finished).not.toHaveBeenCalled();
        await pass(Fast - 1);
        expect(finished).not.toHaveBeenCalled();
        await pass(1);
        expect(finished).toHaveBeenCalledTimes(1);
    });

    it('has not arrived until the fade has ended, by its end or by its time', async () => {
        await show(true);
        expect(told).toEqual([false]);
        await pass(Fast + ARRIVED_MARGIN_MS - 1);
        expect(told).toEqual([false]);
        expect(waitStartedAt).toBeUndefined();
        await act(async () => progressTiming().done!(true));
        expect(told.at(-1)).toBe(true);
        expect(waitStartedAt).toBeDefined();
    });

    it('starts the wait after the fade, not at mount', async () => {
        await show(true);
        await pass(Fast + ARRIVED_MARGIN_MS);
        expect(told.at(-1)).toBe(true);
        expect(waitStartedAt).toBeGreaterThanOrEqual(Fast);
    });
});

(Platform.OS === 'web' ? it.skip : it)('the scrim shading toggle fades over the fast duration too', async () => {
    await show(true);
    const shading = mockTimings.filter((t) => !t.done);
    expect(shading.length).toBeGreaterThan(0);
    for (const t of shading) expect(t).toMatchObject({ duration: Fast, reduceMotion: 'never' });
});
