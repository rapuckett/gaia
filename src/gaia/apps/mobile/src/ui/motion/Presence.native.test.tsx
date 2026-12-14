// Copyright(C) 2026 Advanced Micro Devices, Inc. All rights reserved.
// SPDX-License-Identifier: MIT

import { render, screen } from '@testing-library/react-native';
import { Platform, Text } from 'react-native';
import * as Reanimated from 'react-native-reanimated';
import { motion } from '../tokens/generated';
import { AnimatedRow, AnimatedRows, Presence, Swap } from '.';
import { enteringFrom, exitingFrom } from './layoutAnimations';
import { enterFor, exitFor } from './spec';

type Anim = (values: Record<string, number>) => { initialValues: Record<string, unknown>; animations: Record<string, unknown> };
const anim = (fn: unknown) => fn as Anim;

// The web renderer can't mount react-native-web's DOM in these tests (see jest.config.js); the web build is checked in the gallery.
const describeNative = Platform.OS === 'web' ? describe.skip : describe;
// Android has no entering animation (ENTERING_ENABLED); its own block below checks that content mounts visible.
const itEnter = Platform.OS === 'android' ? it.skip : it;

afterEach(() => jest.restoreAllMocks());

describeNative('Presence', () => {
    it('renders its child when shown and removes it when hidden', async () => {
        const { rerender } = await render(<Presence show><Text testID="child">Saved</Text></Presence>);
        expect(screen.getByTestId('child')).toBeTruthy();
        await rerender(<Presence show={false}><Text testID="child">Saved</Text></Presence>);
        expect(screen.queryByTestId('child')).toBeNull();
    });

    itEnter('hands the view an enter and an exit animation, so reanimated keeps it on screen through the exit', async () => {
        await render(<Presence show kind="slideDown" style={{ opacity: 1 }}><Text testID="child">Saved</Text></Presence>);
        const view = screen.getByTestId('child').parent as unknown as { props: { entering: unknown; exiting: unknown } };
        expect(typeof view.props.entering).toBe('function');
        expect(typeof view.props.exiting).toBe('function');
    });

    itEnter('fades only under Reduce Motion', async () => {
        jest.spyOn(Reanimated, 'useReducedMotion').mockReturnValue(true);
        await render(<Presence show kind="slideUp"><Text testID="child">Saved</Text></Presence>);
        const view = screen.getByTestId('child').parent as unknown as { props: { entering: unknown; exiting: unknown } };
        const enter = anim(view.props.entering)({});
        expect(Object.keys(enter.animations)).toEqual(['opacity']);
        expect(Object.keys(anim(view.props.exiting)({}).animations)).toEqual(['opacity']);
    });

    itEnter('slides 8 pt and fades when motion is allowed', async () => {
        jest.spyOn(Reanimated, 'useReducedMotion').mockReturnValue(false);
        await render(<Presence show kind="slideUp"><Text testID="child">Saved</Text></Presence>);
        const view = screen.getByTestId('child').parent as unknown as { props: { entering: unknown; exiting: unknown } };
        expect(anim(view.props.entering)({}).initialValues).toEqual({ opacity: 0, transform: [{ translateY: 8 }] });
        expect(anim(view.props.exiting)({}).animations).toEqual({ opacity: 0, transform: [{ translateY: 8 }] });
    });
});

describeNative('layout animations', () => {
    itEnter('fade in goes from 0 to 1 and out from 1 to 0', () => {
        expect(anim(enteringFrom(enterFor('fade', false)))({})).toEqual({ initialValues: { opacity: 0 }, animations: { opacity: 1 } });
        expect(anim(exitingFrom(exitFor('fade', false)))({})).toEqual({ initialValues: { opacity: 1 }, animations: { opacity: 0 } });
    });

    itEnter('height grows to the measured height and collapses from the current one', () => {
        expect(anim(enteringFrom(enterFor('height', false)))({ targetHeight: 24 })).toEqual({
            initialValues: { opacity: 0, height: 0 },
            animations: { opacity: 1, height: 24 },
        });
        expect(anim(exitingFrom(exitFor('height', false)))({ currentHeight: 24 })).toEqual({
            initialValues: { opacity: 1, height: 24 },
            animations: { opacity: 0, height: 0 },
        });
    });
});

describeNative('Swap and rows', () => {
    it('remounts the content under a new key so the old one exits while the new one enters', async () => {
        const { rerender } = await render(<Swap keyed="a"><Text testID="t">A</Text></Swap>);
        const first = screen.getByTestId('t').parent;
        await rerender(<Swap keyed="b"><Text testID="t">B</Text></Swap>);
        expect(screen.getByTestId('t').parent).not.toBe(first);
        expect(screen.getByText('B')).toBeTruthy();
    });

    itEnter('gives rows enter and exit animations, and the container the move', async () => {
        jest.spyOn(Reanimated, 'useReducedMotion').mockReturnValue(false);
        await render(<AnimatedRows><AnimatedRow><Text testID="r">Row</Text></AnimatedRow></AnimatedRows>);
        const row = screen.getByTestId('r').parent as unknown as { props: Record<string, unknown>; parent: { props: Record<string, unknown> } };
        expect(typeof row.props.entering).toBe('function');
        expect(typeof row.props.exiting).toBe('function');
        expect((row.props.layout as { ms: number }).ms).toBe(motion.duration.standard);
    });
});

const describeAndroid = Platform.OS === 'android' ? describe : describe.skip;

describeAndroid('Android: content never waits on an entering animation', () => {
    it('Presence, Swap and rows mount with no entering, so nothing can stay stuck at opacity 0', async () => {
        await render(
            <>
                <Presence show kind="slideUp"><Text testID="p">P</Text></Presence>
                <Swap keyed="a"><Text testID="s">S</Text></Swap>
                <AnimatedRows><AnimatedRow><Text testID="r">R</Text></AnimatedRow></AnimatedRows>
            </>,
        );
        for (const id of ['p', 's', 'r']) {
            const view = screen.getByTestId(id).parent as unknown as { props: { entering?: unknown; exiting?: unknown } };
            expect(view.props.entering).toBeUndefined();
            expect(typeof view.props.exiting).toBe('function');
        }
        expect(enteringFrom(enterFor('fade', false))).toBeUndefined();
    });
});
