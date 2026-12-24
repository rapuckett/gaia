// Copyright(C) 2026 Advanced Micro Devices, Inc. All rights reserved.
// SPDX-License-Identifier: MIT

import { act, render, screen } from '@testing-library/react-native';
import { Platform, Text } from 'react-native';
import * as Reanimated from 'react-native-reanimated';

import { FadeAway } from '@/features/new-chat/FadeAway';
import { CollapsingLine } from '@/features/unreachable/CollapsingLine';
import { Presence, Swap } from '@/ui';

import { StartupCover } from './StartupCover';

// Only the fade around it matters here.
jest.mock('./StartupScreen', () => ({ StartupScreen: () => null }));

const NEVER = Reanimated.ReduceMotion.Never;
const SYSTEM = Reanimated.ReduceMotion.System;
const nothing = () => undefined;

// Reanimated jumps to the end under Reduce Motion unless each animation opts out; the mock can't show that, so the option is checked.
describe('fades under Reduce Motion', () => {
    let timing: jest.SpyInstance;
    let reducedSetting: jest.SpyInstance;
    beforeEach(() => {
        reducedSetting = jest.spyOn(Reanimated, 'useReducedMotion').mockReturnValue(true);
        timing = jest.spyOn(Reanimated, 'withTiming');
    });
    afterEach(async () => {
        await screen.unmount();
        jest.restoreAllMocks();
    });
    /** Each animation since the last call: its end value and its Reduce Motion option. */
    const taken = () => timing.mock.calls.splice(0).map(([to, config]) => [to, config?.reduceMotion]);
    /** Runs a view's layout animation as Reanimated would. */
    const run = (id: string, which: 'entering' | 'exiting') => {
        const view = screen.getByTestId(id).parent as unknown as { props: Record<string, (values: object) => { animations: object }> };
        return Object.keys(view.props[which]({}).animations);
    };

    it('the start screen fades in and out', async () => {
        const cover = (leaving: boolean) => <StartupCover upgrading={false} instant={false} leaving={leaving} onLaid={nothing} onGone={nothing} />;
        const { rerender } = await render(cover(false));
        expect(taken()).toContainEqual([1, NEVER]);
        await rerender(cover(true));
        expect(taken()).toContainEqual([0, NEVER]);
    });

    it('the examples fade away', async () => {
        const { rerender } = await render(<FadeAway away={false}><Text>Recipe</Text></FadeAway>);
        taken();
        await rerender(<FadeAway away><Text>Recipe</Text></FadeAway>);
        expect(taken()).toEqual([[0, NEVER]]);
    });

    it.each(['fade', 'height', 'slideUp'] as const)('Presence (%s) enters and leaves with a fade that moves nothing', async (kind) => {
        await render(<Presence show kind={kind}><Text testID="line">Line</Text></Presence>);
        if (Platform.OS === 'ios') expect(run('line', 'entering')).toEqual(['opacity']);
        expect(run('line', 'exiting')).toEqual(['opacity']);
        expect(taken()).toEqual([[1, NEVER], [0, NEVER]]);
    });

    it('Swap cross-fades', async () => {
        await render(<Swap keyed="a"><Text testID="chips">Chips</Text></Swap>);
        if (Platform.OS === 'ios') run('chips', 'entering');
        run('chips', 'exiting');
        expect(taken()).toEqual([[1, NEVER], [0, NEVER]]);
    });

    it('the PC line fades in place, without closing its height', async () => {
        const style = jest.spyOn(Reanimated, 'useAnimatedStyle');
        const { rerender } = await render(<CollapsingLine show><Text>PC</Text></CollapsingLine>);
        await act(async () => undefined);
        expect(Object.keys((style.mock.calls.at(-1)![0] as () => object)())).toEqual(['opacity']);
        await rerender(<CollapsingLine show={false}><Text>PC</Text></CollapsingLine>);
        expect(taken()).toEqual([[1, NEVER], [0, NEVER]]);
    });

    it('a line that moves is still left to the system setting', async () => {
        reducedSetting.mockReturnValue(false);
        await render(<CollapsingLine show><Text>PC</Text></CollapsingLine>);
        expect(taken()).toEqual([[1, SYSTEM]]);
    });
});
