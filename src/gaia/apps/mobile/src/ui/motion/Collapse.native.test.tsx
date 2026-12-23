// Copyright(C) 2026 Advanced Micro Devices, Inc. All rights reserved.
// SPDX-License-Identifier: MIT

import { act, fireEvent, render, screen } from '@testing-library/react-native';
import { Platform, Pressable, Text } from 'react-native';
import * as Reanimated from 'react-native-reanimated';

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

    it.each([
        ['closes its height and the gap', false, { opacity: 0.01, maxHeight: 0, marginTop: -16 }],
        ['only fades under Reduce Motion', true, { opacity: 0.01, marginTop: 0 }],
    ])('%s', async (_what, reduced, end) => {
        jest.spyOn(Reanimated, 'useReducedMotion').mockReturnValue(reduced);
        let frame = (): unknown => undefined;
        jest.spyOn(Reanimated, 'useAnimatedStyle').mockImplementation(((updater: typeof frame) => {
            frame = updater;
            return {};
        }) as never);
        const { rerender } = await render(row(true));
        expect(frame()).toMatchObject({ opacity: 1 });
        await rerender(row(false));
        expect(frame()).toEqual(end);
    });
});
