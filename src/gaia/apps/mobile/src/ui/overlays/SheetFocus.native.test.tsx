// Copyright(C) 2026 Advanced Micro Devices, Inc. All rights reserved.
// SPDX-License-Identifier: MIT

import { act, fireEvent, render, screen } from '@testing-library/react-native';
import type { ReactElement } from 'react';
import { AccessibilityInfo, Dimensions, Platform, Pressable, StyleSheet, Text as RNText } from 'react-native';
import { SafeAreaProvider } from 'react-native-safe-area-context';

import { ThemeProvider } from '../theme/ThemeProvider';
import { Sheet } from './Sheet';
import { SheetHost } from './SheetHost';
import { sheetStore } from './sheetStore';
import { motion } from '../tokens/generated';

// The open animation's end, called by the test: the sheet must wait for it.
const mockAnimationEnds: ((finished: boolean) => void)[] = [];
jest.mock('react-native-reanimated', () => {
    const { View } = jest.requireActual('react-native');
    const { useState } = jest.requireActual('react');
    return {
        __esModule: true,
        default: { View },
        Easing: { bezier: () => undefined },
        ReduceMotion: { Never: 'never' },
        runOnJS: (fn: () => void) => fn,
        useAnimatedStyle: (style: () => object) => style(),
        useReducedMotion: () => true,
        useSharedValue: (value: number) => useState(() => ({ value }))[0],
        withTiming: (value: number, _config: unknown, done?: (finished: boolean) => void) => {
            if (done) mockAnimationEnds.push(done);
            return value;
        },
    };
});
const mockPans: { onDeactivate(e: { velocityY: number }): void }[] = [];
jest.mock('react-native-gesture-handler', () => ({
    GestureDetector: ({ children }: { children: ReactElement }) => children,
    usePanGesture: (config: (typeof mockPans)[number]) => (mockPans.push(config), {}),
}));
jest.mock('react-native-keyboard-controller', () => ({
    KeyboardAvoidingView: ({ children }: { children: ReactElement }) => children,
    useKeyboardState: () => 0,
}));
// SheetHost reads react-native's lazy findNodeHandle export, which a spy on a test's own import of it doesn't reach.
const mockNodeHandle = jest.fn();
jest.mock('react-native/Libraries/ReactNative/RendererProxy', () => ({
    ...jest.requireActual('react-native/Libraries/ReactNative/RendererProxy'),
    findNodeHandle: (node: unknown) => mockNodeHandle(node),
}));

const describeNative = Platform.OS === 'web' ? describe.skip : describe;

const wrap = ({ children }: { children: ReactElement }) => (
    <SafeAreaProvider initialMetrics={{ frame: { x: 0, y: 0, width: 390, height: 800 }, insets: { top: 0, left: 0, right: 0, bottom: 0 } }}>
        <ThemeProvider>
            <SheetHost>{children}</SheetHost>
        </ThemeProvider>
    </SafeAreaProvider>
);

const layout = { nativeEvent: { layout: { x: 0, y: 0, width: 300, height: 40 } } };
// The nearest view that reports its layout: layout events don't bubble on a device.
type HostEl = ReturnType<typeof screen.getByTestId>;
const laidOut = (el: HostEl) => {
    let node: HostEl | null = el;
    while (node && !node.props.onLayout) node = node.parent;
    if (!node) throw new Error('no view with onLayout above this element');
    return node;
};
const endAnimations = () => act(() => mockAnimationEnds.splice(0).forEach((done) => done(true)));

describeNative('sheet screen-reader focus', () => {
    let focus: jest.SpyInstance;
    let nodes: unknown[];
    beforeEach(() => {
        sheetStore.reset();
        mockAnimationEnds.length = 0;
        nodes = [];
        mockNodeHandle.mockImplementation((node: unknown) => {
            if (node == null) return null;
            nodes.push(node);
            return 77;
        });
        focus = jest.spyOn(AccessibilityInfo, 'setAccessibilityFocus').mockImplementation(() => undefined);
        focus.mockClear();
    });
    afterEach(() => jest.restoreAllMocks());

    it('focuses the title once the sheet has finished opening and laid it out, and leaves the overlay unlabeled', async () => {
        await render(
            <Sheet open title="Pick a model" onClose={() => undefined}>
                <RNText>body</RNText>
            </Sheet>,
            { wrapper: wrap },
        );
        // A labeled overlay would be its own TalkBack stop, reading the title twice.
        expect(screen.getByTestId('sheet-host-overlay').props.accessibilityLabel).toBeUndefined();
        const title = screen.getByRole('header', { name: 'Pick a model' });
        await act(async () => {
            fireEvent(laidOut(title), 'layout', layout);
        });
        expect(focus).not.toHaveBeenCalled();
        await endAnimations();
        expect(focus).toHaveBeenCalledTimes(1);
        expect(focus).toHaveBeenCalledWith(77);
        // The title's own text, which carries the header role, takes the focus.
        expect(nodes).toHaveLength(1);
        expect((nodes[0] as { props: { accessibilityRole?: string; children?: unknown } }).props).toMatchObject({ accessibilityRole: 'header', children: 'Pick a model' });
        await act(async () => {
            fireEvent(laidOut(title), 'layout', layout);
        });
        expect(focus).toHaveBeenCalledTimes(1);
    });

    it('gives the title its focus again when it moves into the scroller', async () => {
        // A phone's width: the wide layout's title never moves.
        const window = Dimensions.get('window');
        await act(async () => Dimensions.set({ window: { ...window, width: 390, height: 800 }, screen: Dimensions.get('screen') }));
        await render(
            <Sheet open title="Pick a model" onClose={() => undefined} footer={<RNText>buttons</RNText>}>
                <RNText>body</RNText>
            </Sheet>,
            { wrapper: wrap },
        );
        await act(async () => {
            fireEvent(laidOut(screen.getByRole('header', { name: 'Pick a model' })), 'layout', layout);
        });
        await endAnimations();
        expect(focus).toHaveBeenCalledTimes(1);
        const tall = (id: string, height: number) => fireEvent(screen.getByTestId(id), 'layout', { nativeEvent: { layout: { x: 0, y: 0, width: 300, height } } });
        await act(async () => {
            tall('sheet-title-box', 600);
            tall('sheet-footer', 600);
            tall('sheet-content', 900);
        });
        expect(focus).toHaveBeenCalledTimes(2);
        await act(async () => Dimensions.set({ window, screen: Dimensions.get('screen') }));
    });

    it('focuses the body of an untitled sheet when it is laid out after the animation ends', async () => {
        await render(
            <Sheet open onClose={() => undefined}>
                <RNText testID="first">first action</RNText>
            </Sheet>,
            { wrapper: wrap },
        );
        expect(screen.getByTestId('sheet-host-overlay').props.accessibilityLabel).toBeUndefined();
        await endAnimations();
        expect(focus).not.toHaveBeenCalled();
        await act(async () => {
            fireEvent(laidOut(screen.getByTestId('first')), 'layout', layout);
        });
        expect(focus).toHaveBeenCalledTimes(1);
        expect(focus).toHaveBeenCalledWith(77);
    });

    describe('a sheet shown over another', () => {
        const hidden = { includeHiddenElements: true };
        const both = (over: boolean, closeForm = () => undefined as void, closeOver = () => undefined as void) => (
            <>
                <Sheet open title="The form" onClose={closeForm}>
                    <RNText>form body</RNText>
                </Sheet>
                <Sheet open={over} over title="The question" onClose={closeOver}>
                    <RNText>question body</RNText>
                </Sheet>
            </>
        );
        const layers = () => screen.getAllByTestId('sheet-host-overlay', hidden);
        const shade = (i: number) => {
            const parent = screen.getAllByTestId('sheet-scrim', hidden)[i]!.parent!;
            return StyleSheet.flatten(parent.props.style).opacity;
        };

        it('takes the taps and the screen reader from the one below, darkens the screen once, and gives it all back', async () => {
            const view = await render(both(false), { wrapper: wrap });
            const title = screen.getByRole('header', { name: 'The form' });
            await act(async () => {
                fireEvent(laidOut(title), 'layout', layout);
            });
            await endAnimations();
            expect(focus).toHaveBeenCalledTimes(1);

            await view.rerender(both(true));
            await view.rerender(both(true));
            const [form, question] = layers();
            expect(form!.props).toMatchObject({ pointerEvents: 'none', accessibilityElementsHidden: true, importantForAccessibility: 'no-hide-descendants', accessibilityViewIsModal: false });
            expect(question!.props).toMatchObject({ pointerEvents: 'auto', accessibilityElementsHidden: false, accessibilityViewIsModal: true });
            expect([shade(0), shade(1)]).toEqual([0, 1]);

            focus.mockClear();
            nodes = [];
            await view.rerender(both(false));
            await act(async () => new Promise((resolve) => setTimeout(resolve, motion.duration.Fast + 30)));
            await view.rerender(both(false));
            expect(layers()).toHaveLength(1);
            expect(layers()[0]!.props).toMatchObject({ pointerEvents: 'auto', accessibilityElementsHidden: false, accessibilityViewIsModal: true });
            expect(shade(0)).toBe(1);
            expect(focus).toHaveBeenCalledTimes(1);
            expect((nodes[0] as { props: object }).props).toMatchObject({ children: 'The form' });
        });

        it('a tap on a control of the lower sheet, or on its scrim, does nothing until the top one has gone', async () => {
            const save = jest.fn();
            const closeForm = jest.fn();
            const stack = (over: boolean) => (
                <>
                    <Sheet open title="The form" onClose={closeForm}>
                        <Pressable testID="save" onPress={save}><RNText>Save</RNText></Pressable>
                    </Sheet>
                    <Sheet open={over} over title="The question" onClose={() => undefined}>
                        <RNText>question body</RNText>
                    </Sheet>
                </>
            );
            const view = await render(stack(true), { wrapper: wrap });
            await fireEvent.press(screen.getByTestId('save', hidden));
            await fireEvent.press(screen.getAllByTestId('sheet-scrim', hidden)[0]!);
            expect(save).not.toHaveBeenCalled();
            expect(closeForm).not.toHaveBeenCalled();
            await view.rerender(stack(false));
            await act(async () => new Promise((resolve) => setTimeout(resolve, motion.duration.Fast + 30)));
            await view.rerender(stack(false));
            await fireEvent.press(screen.getByTestId('save', hidden));
            expect(save).toHaveBeenCalledTimes(1);
        });

        it('Escape and swipe close only the top one', async () => {
            const closeForm = jest.fn();
            const closeOver = jest.fn();
            await render(both(true, closeForm, closeOver), { wrapper: wrap });
            await act(async () => layers()[1]!.props.onAccessibilityEscape());
            expect(closeOver).toHaveBeenCalledTimes(1);
            await act(async () => mockPans.at(-1)!.onDeactivate({ velocityY: 2000 }));
            expect(closeOver).toHaveBeenCalledTimes(2);
            expect(closeForm).not.toHaveBeenCalled();
        });
    });
});
