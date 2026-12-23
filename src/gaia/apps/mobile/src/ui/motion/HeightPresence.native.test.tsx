// Copyright(C) 2026 Advanced Micro Devices, Inc. All rights reserved.
// SPDX-License-Identifier: MIT

import { act, fireEvent, render, screen } from '@testing-library/react-native';
import { Platform, Text } from 'react-native';
import * as Reanimated from 'react-native-reanimated';
import { Stack, ThemeProvider } from '@/ui';
import { motion } from '../tokens/generated';
import { Presence } from '.';
import { HeightPresence } from './HeightPresence';

const describeNative = Platform.OS === 'web' ? describe.skip : describe;
const { Fast, standard } = motion.duration;
/** Longer than any animation here plus its settle margin. */
const LATER = 1000;

type Frame = { height?: number | 'auto'; opacity?: number; marginBottom?: number };
let frame: () => Frame;
let timings: { to: number; duration: number; delay: number }[];

beforeEach(() => {
    jest.useFakeTimers();
    timings = [];
    jest.spyOn(Reanimated, 'useReducedMotion').mockReturnValue(false);
    jest.spyOn(Reanimated, 'useAnimatedStyle').mockImplementation(((updater: () => Frame) => {
        frame = updater;
        return {};
    }) as never);
    jest.spyOn(Reanimated, 'withTiming').mockImplementation(((to: number, config: { duration: number }) => {
        timings.push({ to, duration: config.duration, delay: 0 });
        return to;
    }) as never);
    jest.spyOn(Reanimated, 'withDelay').mockImplementation(((delay: number, value: number) => {
        timings[timings.length - 1]!.delay = delay;
        return value;
    }) as never);
});
afterEach(() => {
    jest.useRealTimers();
    jest.restoreAllMocks();
});

const line = (show: boolean, text = 'Locked') => (
    <Presence show={show} kind="height">
        <Text testID="child">{show ? text : ''}</Text>
    </Presence>
);
const content = () => screen.queryByTestId('child', { includeHiddenElements: true });
const measure = (height: number) => fireEvent(content()!.parent!, 'layout', { nativeEvent: { layout: { height } } });
const pass = (ms: number) => act(() => jest.advanceTimersByTime(ms));

async function shown() {
    const view = await render(line(false));
    await view.rerender(line(true));
    await measure(40);
    await pass(LATER);
    timings = [];
    return view;
}

describeNative('height Presence', () => {
    it('enters from no height once measured, the text fading in over the last 60%', async () => {
        const view = await render(line(false));
        expect(content()).toBeNull();
        await view.rerender(line(true));
        expect(frame().height).toBe(0);
        expect(frame().opacity).toBeLessThan(0.05);
        await measure(40);
        expect(timings).toContainEqual({ to: 40, duration: standard, delay: 0 });
        expect(timings).toContainEqual({ to: 1, duration: standard * 0.6, delay: standard * 0.4 });
    });

    it('exits by fading first and then collapsing, keeping the text it showed', async () => {
        const view = await shown();
        await view.rerender(line(false));
        expect(content()!.props.children).toBe('Locked');
        expect(timings).toContainEqual({ to: 0, duration: standard * 0.4, delay: 0 });
        expect(timings).toContainEqual({ to: 0, duration: standard * 0.6, delay: standard * 0.4 });
    });

    it('unmounts only after the height has had time to reach 0', async () => {
        const view = await shown();
        await view.rerender(line(false));
        await pass(standard - 1);
        expect(content()).toBeTruthy();
        await pass(LATER);
        expect(content()).toBeNull();
    });

    it('hides what is leaving from screen readers and touches', async () => {
        const view = await shown();
        await view.rerender(line(false));
        expect(screen.queryByTestId('child')?.props.testID ?? 'child').toBe('child');
        const wrapper = content()!.parent!.parent!;
        expect(wrapper.props.accessibilityElementsHidden).toBe(true);
        expect(wrapper.props.importantForAccessibility).toBe('no-hide-descendants');
        expect(wrapper.props.pointerEvents).toBe('none');
    });

    it('carries on when shown again part way through leaving, without remounting', async () => {
        const view = await shown();
        const node = content();
        await view.rerender(line(false));
        await pass(50);
        await view.rerender(line(true));
        expect(content()).toBe(node);
        expect(timings).toContainEqual({ to: 40, duration: standard, delay: 0 });
        await pass(LATER);
        expect(frame()).toMatchObject({ height: 40, opacity: 1 });
    });

    it('animates to the new height when the content changes', async () => {
        const view = await shown();
        await view.rerender(line(true, 'A longer reason'));
        await measure(60);
        expect(timings).toContainEqual({ to: 60, duration: Fast, delay: 0 });
    });

    it('under Reduce Motion changes the height in one step and only cross-fades', async () => {
        jest.spyOn(Reanimated, 'useReducedMotion').mockReturnValue(true);
        const view = await render(line(false));
        await view.rerender(line(true));
        await measure(40);
        expect(frame().height).toBe(40);
        expect(timings).toEqual([{ to: 1, duration: Fast, delay: 0 }]);
        timings = [];
        await view.rerender(line(false));
        expect(timings).toEqual([{ to: 0, duration: Fast, delay: 0 }]);
        expect(frame().height).toBe(40);
        await pass(LATER);
        expect(content()).toBeNull();
    });

    it('never stays hidden when the content is not measured, or measures 0', async () => {
        const view = await render(line(false));
        await view.rerender(line(true));
        await measure(0);
        await pass(LATER);
        expect(frame()).toMatchObject({ height: 'auto', opacity: 1 });
        await measure(40);
        expect(frame()).toMatchObject({ height: 40, opacity: 1 });
    });

    it('does not grow a list row status that is there at the first render, only fades it in', async () => {
        await render(
            <HeightPresence show stillAtFirst>
                <Text testID="child">Working</Text>
            </HeightPresence>,
        );
        expect(frame().height).toBe('auto');
        await measure(40);
        expect(frame().height).toBe(40);
        expect(timings.every((t) => t.to === 1)).toBe(true);
    });

    it('slides in for a caller that mounts it only when shown, and leaves at once with its gap', async () => {
        const tree = (on: boolean) => (
            <ThemeProvider>
                <Stack gap="md">
                    <Text>Above</Text>
                    {on ? (
                        <Presence show kind="height">
                            <Text testID="child">Saved</Text>
                        </Presence>
                    ) : null}
                </Stack>
            </ThemeProvider>
        );
        const view = await render(tree(false));
        await view.rerender(tree(true));
        expect(frame().height).toBe(0);
        expect(frame().marginBottom).toBeLessThan(0);
        await measure(40);
        expect(timings).toContainEqual({ to: 40, duration: standard, delay: 0 });
        await view.rerender(tree(false));
        expect(content()).toBeNull();
    });

    it('cancels the gap of the Stack it sits in while it has no height', async () => {
        const tree = (show: boolean) => (
            <ThemeProvider>
                <Stack gap="md">
                    <Text>Above</Text>
                    {line(show)}
                </Stack>
            </ThemeProvider>
        );
        const view = await render(tree(false));
        await view.rerender(tree(true));
        expect(frame().marginBottom).toBeLessThan(0);
        await measure(40);
        await pass(LATER);
        expect(frame().marginBottom).toBeCloseTo(0);
    });
});
