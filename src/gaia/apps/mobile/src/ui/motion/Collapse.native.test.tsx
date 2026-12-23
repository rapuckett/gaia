// Copyright(C) 2026 Advanced Micro Devices, Inc. All rights reserved.
// SPDX-License-Identifier: MIT

import { act, fireEvent, render, screen } from '@testing-library/react-native';
import { Platform, Pressable, Text } from 'react-native';
import * as Reanimated from 'react-native-reanimated';

import { motion } from '../tokens/generated';
import { Collapse } from '.';

const describeNative = Platform.OS === 'web' ? describe.skip : describe;
const hidden = { includeHiddenElements: true };

describeNative('Collapse', () => {
    beforeEach(() => jest.useFakeTimers());
    afterEach(() => {
        jest.restoreAllMocks();
        jest.useRealTimers();
    });

    const row = (show: boolean, onPress = jest.fn()) => (
        <Collapse show={show} gap={16}>
            <Pressable testID="row" onPress={onPress}><Text>Row</Text></Pressable>
        </Collapse>
    );

    it('stays while it leaves, out of reach of taps and screen readers, then is gone', async () => {
        const onPress = jest.fn();
        const { rerender } = await render(row(true, onPress));
        await fireEvent.press(screen.getByTestId('row'));
        expect(onPress).toHaveBeenCalledTimes(1);
        await rerender(row(false, onPress));
        expect(screen.queryByTestId('row')).toBeNull();
        await fireEvent.press(screen.getByTestId('row', hidden));
        expect(onPress).toHaveBeenCalledTimes(1);
        await act(async () => void jest.advanceTimersByTime(1000));
        expect(screen.queryByTestId('row', hidden)).toBeNull();
    });

    it('is back at once when shown again while it leaves', async () => {
        const { rerender } = await render(row(true));
        await rerender(row(false));
        await rerender(row(true));
        await act(async () => void jest.advanceTimersByTime(1000));
        expect(screen.getByTestId('row')).toBeTruthy();
    });

    describe('its animation', () => {
        const { Fast, standard } = motion.duration;
        let frame: () => unknown;
        let timings: { to: number; duration: number; delay: number }[];

        async function mount(show: boolean, reduced: boolean) {
            timings = [];
            jest.spyOn(Reanimated, 'useReducedMotion').mockReturnValue(reduced);
            jest.spyOn(Reanimated, 'useAnimatedStyle').mockImplementation(((updater: typeof frame) => {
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
            return render(row(show));
        }
        const measure = () => fireEvent(screen.getByTestId('row', hidden).parent!, 'layout', { nativeEvent: { layout: { height: 40 } } });

        it('is simply there when shown from the start', async () => {
            await mount(true, false);
            await measure();
            expect(timings).toEqual([]);
            expect(frame()).toEqual({ height: 'auto', opacity: 1, marginTop: 0 });
        });

        it('leaves by fading in the first 40%, then closing its height and the gap', async () => {
            const { rerender } = await mount(true, false);
            await measure();
            await rerender(row(false));
            const close = { to: 0, duration: standard * 0.6, delay: standard * 0.4 };
            expect(timings).toEqual([{ to: 0, duration: standard * 0.4, delay: 0 }, close, close]);
            expect(frame()).toEqual({ height: 0, opacity: 0, marginTop: -16 });
        });

        it('comes back by opening its height, the content fading in over the last 60%', async () => {
            const { rerender } = await mount(false, false);
            await rerender(row(true));
            expect(frame()).toEqual({ height: 0, opacity: 0.01, marginTop: -16 });
            await measure();
            expect(timings).toContainEqual({ to: 40, duration: standard, delay: 0 });
            expect(timings).toContainEqual({ to: 1, duration: standard * 0.6, delay: standard * 0.4 });
            await act(async () => void jest.advanceTimersByTime(1000));
            expect(frame()).toEqual({ height: 'auto', opacity: 1, marginTop: 0 });
        });

        it('shows content that is never measured', async () => {
            const { rerender } = await mount(false, false);
            await rerender(row(true));
            await act(async () => void jest.advanceTimersByTime(1000));
            expect(frame()).toEqual({ height: 'auto', opacity: 1, marginTop: 0 });
        });

        it('only fades under Reduce Motion', async () => {
            const { rerender } = await mount(true, true);
            await measure();
            await rerender(row(false));
            expect(timings).toEqual([{ to: 0, duration: Fast, delay: 0 }]);
            expect(frame()).toEqual({ height: 'auto', opacity: 0, marginTop: 0 });
        });
    });
});
