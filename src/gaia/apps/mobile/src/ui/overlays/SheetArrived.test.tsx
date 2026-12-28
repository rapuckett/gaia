// Copyright(C) 2026 Advanced Micro Devices, Inc. All rights reserved.
// SPDX-License-Identifier: MIT

import { act, useLayoutEffect, type ReactNode } from 'react';
import { Platform } from 'react-native';
import { SafeAreaProvider } from 'react-native-safe-area-context';
import { createRoot as createTestRoot } from 'test-renderer';

import { ThemeProvider } from '../theme/ThemeProvider';
import { motion } from '../tokens/generated';
import { Sheet } from './Sheet';
import { ARRIVED_MARGIN_MS, SheetHost, useSheetArrived } from './SheetHost';
import { sheetStore } from './sheetStore';

let mockReduced = false;
/** The end of each slide so far, in or out, called by the test. */
let mockEnds: ((finished: boolean) => void)[] = [];
jest.mock('react-native-reanimated', () => {
    // eslint-disable-next-line @typescript-eslint/no-require-imports
    const { View } = require('react-native');
    return {
        __esModule: true,
        default: { View },
        Easing: { bezier: () => undefined },
        ReduceMotion: { Never: 'never' },
        runOnJS: (fn: unknown) => fn,
        useAnimatedStyle: () => ({}),
        useReducedMotion: () => mockReduced,
        useSharedValue: (value: number) => ({ value }),
        withTiming: (value: number, _config: unknown, done?: (finished: boolean) => void) => {
            if (done) mockEnds.push(done);
            return value;
        },
    };
});

(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;

/** What each commit of the sheet's content was told. */
let told: boolean[] = [];
function Probe() {
    const arrived = useSheetArrived();
    useLayoutEffect(() => {
        told.push(arrived);
    });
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
                            <Probe />
                        </Sheet>
                    </SheetHost>
                </ThemeProvider>
            </SafeAreaProvider>,
        ),
    );
const pass = (ms: number) => act(async () => { jest.advanceTimersByTime(ms); });
const end = (slide: number, finished = true) => act(async () => mockEnds.at(slide)!(finished));
const arrived = () => told.at(-1);

beforeEach(() => {
    jest.useFakeTimers();
    sheetStore.reset();
    mockReduced = false;
    mockEnds = [];
    told = [];
    if (Platform.OS === 'web') {
        (globalThis as { ResizeObserver?: unknown }).ResizeObserver = class { observe() {} unobserve() {} disconnect() {} };
        // Only the web project may load it; the component test renderer can't mount its DOM.
        // eslint-disable-next-line @typescript-eslint/no-require-imports
        root = (require('react-dom/client') as { createRoot(node: Element): Root }).createRoot(document.createElement('div'));
    } else root = createTestRoot();
});
afterEach(async () => {
    await act(async () => root.unmount());
    jest.useRealTimers();
});

it('a sheet has arrived once its slide ends, and stays so on its way out', async () => {
    await show(true);
    expect(arrived()).toBe(false);
    await end(-1, false);
    expect(arrived()).toBe(false);
    await end(-1);
    expect(arrived()).toBe(true);
    told = [];
    await show(false);
    expect(told).not.toContain(false);
});

it('one opened again as it closes has not until its new slide ends', async () => {
    await show(true);
    await end(-1);
    await show(false);
    await pass(motion.duration.Fast / 2);
    told = [];
    await show(true);
    // From its very first commit: none may be painted as arrived.
    expect(told.length).toBeGreaterThan(0);
    expect(told).not.toContain(true);
    await pass(motion.duration.standard);
    expect(arrived()).toBe(false);
    await end(-1);
    expect(arrived()).toBe(true);
});

it("an opening cut short says nothing about the next, by its late end or by its time", async () => {
    await show(true);
    const first = mockEnds.length - 1;
    await pass(100);
    await show(false);
    await pass(motion.duration.Fast / 2);
    await show(true);
    await end(first);
    expect(arrived()).toBe(false);
    // The first opening's own time runs out here.
    await pass(motion.duration.standard + ARRIVED_MARGIN_MS - 100);
    expect(arrived()).toBe(false);
    await pass(100);
    expect(arrived()).toBe(true);
});

it.each(['its end', 'its time'])('Reduce Motion turned on as a sheet slides in leaves it to arrive by %s', async (by) => {
    await show(true);
    const first = mockEnds.length - 1;
    mockReduced = true;
    await show(true);
    expect(mockEnds.length - 1).toBeGreaterThan(first);
    expect(arrived()).toBe(false);
    if (by === 'its end') await end(-1);
    else await pass(motion.duration.Fast + ARRIVED_MARGIN_MS);
    expect(arrived()).toBe(true);
    mockReduced = false;
    await show(true);
    expect(arrived()).toBe(true);
});

it.each(['its end', 'its time'])('under Reduce Motion it has not before its opening has run, and has by %s', async (by) => {
    mockReduced = true;
    await show(true);
    expect(told.length).toBeGreaterThan(0);
    expect(told).not.toContain(true);
    if (by === 'its end') await end(-1);
    else await pass(motion.duration.Fast + ARRIVED_MARGIN_MS);
    expect(arrived()).toBe(true);

    await show(false);
    told = [];
    await show(true);
    expect(told).not.toContain(true);
    await pass(motion.duration.Fast + ARRIVED_MARGIN_MS);
    expect(arrived()).toBe(true);
});
