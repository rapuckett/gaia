// Copyright(C) 2026 Advanced Micro Devices, Inc. All rights reserved.
// SPDX-License-Identifier: MIT

import { act, fireEvent, render, renderHook, screen } from '@testing-library/react-native';
import type { ReactNode } from 'react';
import { AccessibilityInfo, Platform, StyleSheet } from 'react-native';
import * as Reanimated from 'react-native-reanimated';
import { SafeAreaProvider } from 'react-native-safe-area-context';

import { Button, ChoiceList, LockGroup, Notice, PillTabs, Switch, TextField, ThemeProvider, useTheme } from '@/ui';

import { motion } from '../tokens/generated';
import { LOCK_REASON_MS } from './locked';

// jest.setup.js draws every icon as nothing; here the lock is a host element, so its screen-reader props can be read.
jest.mock('lucide-react-native', () => {
    const { createElement } = jest.requireActual('react');
    const LockGlyph = (props: object) => createElement('LockGlyph', { ...props, testID: 'lock-glyph' });
    const none = () => null;
    return new Proxy({ __esModule: true }, { get: (target, name) => (name in target ? true : name === 'Lock' ? LockGlyph : none) });
});

const describeNative = Platform.OS === 'web' ? describe.skip : describe;

const wrap = ({ children }: { children: ReactNode }) => (
    <SafeAreaProvider initialMetrics={{ frame: { x: 0, y: 0, width: 390, height: 800 }, insets: { top: 0, left: 0, right: 0, bottom: 0 } }}>
        <ThemeProvider>{children}</ThemeProvider>
    </SafeAreaProvider>
);

const REASON = 'Controlled by GAIA_EXAMPLE.';
const locked = { reason: REASON };

const warningColor = async () => (await renderHook(() => useTheme(), { wrapper: wrap })).result.current.colors.accentYellow;

type Fade = (values: object) => { animations: object };

/** The view that fades a reason in and out. */
function fadingView(text: string) {
    let node: ReturnType<typeof screen.getByText> | null = screen.getByText(text);
    while (node && !node.props.exiting) node = node.parent;
    if (!node) throw new Error(`nothing fades "${text}"`);
    return node as unknown as { props: { entering: Fade; exiting: Fade } };
}

/** The live regions a line sits in, itself included. */
function liveAbove(line: ReturnType<typeof screen.getByText>): unknown[] {
    const found: unknown[] = [];
    for (let node: typeof line | null = line; node; node = node.parent) {
        const { accessibilityLiveRegion, 'aria-live': live } = node.props;
        for (const region of [accessibilityLiveRegion, live]) if (region && region !== 'none' && region !== 'off') found.push(region);
    }
    return found;
}

beforeEach(() => jest.useFakeTimers());
afterEach(() => jest.useRealTimers());

describeNative('locked controls', () => {
    const controls = [
        {
            name: 'Switch',
            id: 'ctl',
            mount: (press: jest.Mock) => <Switch value={false} onValueChange={press} label="Summarize" locked={locked} testID="ctl" />,
        },
        {
            name: 'Button',
            id: 'ctl',
            mount: (press: jest.Mock) => <Button label="Save" onPress={press} locked={locked} testID="ctl" />,
        },
        {
            name: 'ChoiceList',
            id: 'ctl-option-a',
            mount: (press: jest.Mock) => <ChoiceList options={[{ value: 'a', label: 'Alpha', locked }]} onChange={press} testID="ctl" />,
        },
        {
            name: 'PillTabs',
            id: 'ctl-a',
            mount: (press: jest.Mock) => <PillTabs tabs={[{ value: 'a', label: 'Alpha', locked }, { value: 'b', label: 'Beta' }]} value="b" onChange={press} testID="ctl" />,
        },
    ];

    it.each(controls)('$name: announces disabled with the reason as its hint, and the lock icon is hidden from the screen reader', async ({ id, mount }) => {
        await render(mount(jest.fn()), { wrapper: wrap });
        const control = screen.getByTestId(id);
        expect(control).toBeDisabled();
        expect(control.props.accessibilityHint).toBe(REASON);
        const glyphs = control.queryAll((n) => n.props.testID === 'lock-glyph');
        expect(glyphs).toHaveLength(1);
        expect(glyphs[0]?.props).toMatchObject({ importantForAccessibility: 'no-hide-descendants', accessible: false });
    });

    it.each(controls)('$name: a tap shows the reason in the warning tone, does nothing else, and the line clears after 5 s', async ({ id, mount }) => {
        const press = jest.fn();
        // Read first: renderHook repoints `screen` at its own tree.
        const warning = await warningColor();
        await render(mount(press), { wrapper: wrap });
        expect(screen.queryByText(REASON)).toBeNull();
        await fireEvent.press(screen.getByTestId(id));
        const line = screen.getByText(REASON);
        expect(StyleSheet.flatten(line.props.style).color).toBe(warning);
        expect(press).not.toHaveBeenCalled();
        await act(async () => {
            jest.advanceTimersByTime(LOCK_REASON_MS - 1);
        });
        expect(screen.queryByText(REASON)).toBeTruthy();
        await act(async () => {
            jest.advanceTimersByTime(1);
        });
        expect(screen.queryByText(REASON)).toBeNull();
    });

    it('the reason clears at once when the lock lifts', async () => {
        const view = await render(<Switch value={false} onValueChange={jest.fn()} label="Summarize" locked={locked} testID="ctl" />, { wrapper: wrap });
        await fireEvent.press(screen.getByTestId('ctl'));
        expect(screen.queryByText(REASON)).toBeTruthy();
        await view.rerender(<Switch value={false} onValueChange={jest.fn()} label="Summarize" testID="ctl" />);
        expect(screen.queryByText(REASON)).toBeNull();
    });

    // Another option stays locked, so the list as a whole is still locked when this one is freed.
    const lifting = [
        {
            name: 'Switch',
            id: 'ctl',
            draw: (lock?: typeof locked) => <Switch value={false} onValueChange={jest.fn()} label="Summarize" locked={lock} testID="ctl" />,
        },
        {
            name: 'ChoiceList',
            id: 'ctl-option-a',
            draw: (lock?: typeof locked) => <ChoiceList options={[{ value: 'a', label: 'Alpha', locked: lock }, { value: 'b', label: 'Beta', locked }]} onChange={jest.fn()} testID="ctl" />,
        },
        {
            name: 'PillTabs',
            id: 'ctl-a',
            draw: (lock?: typeof locked) => <PillTabs tabs={[{ value: 'a', label: 'Alpha', locked: lock }, { value: 'b', label: 'Beta', locked }]} value="c" onChange={jest.fn()} testID="ctl" />,
        },
        {
            name: 'PillTabs, its only lock',
            id: 'ctl-a',
            draw: (lock?: typeof locked) => <PillTabs tabs={[{ value: 'a', label: 'Alpha', locked: lock }]} value="b" onChange={jest.fn()} testID="ctl" />,
        },
    ];

    it.each(lifting)('$name: lifting the lock removes the reason and keeps the same control mounted', async ({ id, draw }) => {
        const view = await render(draw(locked), { wrapper: wrap });
        const control = screen.getByTestId(id);
        await fireEvent.press(control);
        expect(screen.getByText(REASON)).toBeTruthy();
        await view.rerender(draw());
        expect(screen.queryByText(REASON)).toBeNull();
        expect(screen.getByTestId(id)).toBe(control);
        expect(control).toBeEnabled();
    });

    // Android reads any change inside a live region itself, so a line within one would be heard twice.
    it.each([
        ...controls,
        {
            name: 'Notice',
            id: 'button',
            mount: (press: jest.Mock) => <Notice tone="warning" message="Something to do" action={{ label: 'Do it', onPress: press, locked }} />,
        },
        {
            name: 'TextField',
            id: 'ctl',
            mount: (press: jest.Mock) => <TextField value="" onChangeText={press} accessibilityLabel="Name" locked={locked} error="Too short" testID="ctl" />,
        },
    ])(`$name: a tap's reason is heard once on ${Platform.OS}`, async ({ id, mount }) => {
        const said = jest.spyOn(AccessibilityInfo, 'announceForAccessibility').mockImplementation(() => undefined);
        await render(mount(jest.fn()), { wrapper: wrap });
        const control = id === 'button' ? screen.getByRole('button') : screen.getByTestId(id);
        said.mockClear();
        await fireEvent.press(control);
        expect(said.mock.calls).toEqual([[REASON]]);
        expect(liveAbove(screen.getByText(REASON))).toEqual([]);
        said.mockRestore();
    });

    it('says each reason aloud, and only the control tapped last keeps its line', async () => {
        const said = jest.spyOn(AccessibilityInfo, 'announceForAccessibility').mockImplementation(() => undefined);
        await render(
            <>
                <Button label="Save" onPress={jest.fn()} locked={locked} testID="one" />
                <Button label="Run" onPress={jest.fn()} locked={{ reason: 'Another reason.' }} testID="two" />
            </>,
            { wrapper: wrap },
        );
        await fireEvent.press(screen.getByTestId('one'));
        await fireEvent.press(screen.getByTestId('two'));
        expect(said.mock.calls).toEqual([[REASON], ['Another reason.']]);
        expect(screen.queryByText(REASON)).toBeNull();
        expect(screen.getByText('Another reason.')).toBeTruthy();
        await fireEvent.press(screen.getByTestId('two'));
        expect(said).toHaveBeenCalledTimes(3);
        expect(screen.getByText('Another reason.')).toBeTruthy();
        said.mockRestore();
    });

    it('says nothing on mount or when drawn again, and says a reason still showing again on a second tap', async () => {
        const said = jest.spyOn(AccessibilityInfo, 'announceForAccessibility').mockImplementation(() => undefined);
        const draw = (label: string) => <Switch value={false} onValueChange={jest.fn()} label={label} locked={{ ...locked, away: true }} testID="ctl" />;
        const view = await render(draw('One'), { wrapper: wrap });
        await view.rerender(draw('Two'));
        expect(said).not.toHaveBeenCalled();
        await fireEvent.press(screen.getByTestId('ctl'));
        await view.rerender(draw('Three'));
        expect(said).toHaveBeenCalledTimes(1);
        expect(screen.getByText(REASON)).toBeTruthy();
        await fireEvent.press(screen.getByTestId('ctl'));
        expect(said).toHaveBeenCalledTimes(2);
        said.mockRestore();
    });

    const OTHER = 'Another reason.';
    const two = [
        {
            name: 'two controls',
            draw: () => (
                <>
                    <Button label="Save" onPress={jest.fn()} locked={locked} testID="one" />
                    <Button label="Run" onPress={jest.fn()} locked={{ reason: OTHER }} testID="two" />
                </>
            ),
        },
        {
            name: 'two controls sharing a line',
            draw: () => (
                <LockGroup locked={locked}>
                    <Button label="Save" onPress={jest.fn()} locked={locked} testID="one" />
                    <Button label="Run" onPress={jest.fn()} locked={{ reason: OTHER }} testID="two" />
                </LockGroup>
            ),
        },
    ];

    it.each(two)('$name: the reason replaced leaves with the fast fade while the new one grows in at the standard duration', async ({ draw }) => {
        // jest.setup.js turns Reduce Motion on for every test.
        const reduced = jest.spyOn(Reanimated, 'useReducedMotion').mockReturnValue(false);
        const timing = jest.spyOn(Reanimated, 'withTiming');
        await render(draw(), { wrapper: wrap });
        await fireEvent.press(screen.getByTestId('one'));
        const before = fadingView(REASON);
        await fireEvent.press(screen.getByTestId('two'));
        expect(screen.queryByText(REASON)).toBeNull();
        // A view of its own: the same one with new words would have swapped them at once.
        expect(fadingView(OTHER)).not.toBe(before);
        timing.mockClear();
        expect(Object.keys(before.props.exiting({ currentHeight: 20 }).animations)).toEqual(['opacity', 'height']);
        expect(timing.mock.calls.map(([to, config]) => [to, config?.duration])).toEqual([[0, motion.duration.Fast], [0, motion.duration.Fast]]);
        if (Platform.OS === 'ios') {
            timing.mockClear();
            expect(Object.keys(fadingView(OTHER).props.entering({ targetHeight: 20 }).animations)).toEqual(['opacity', 'height']);
            expect(timing.mock.calls.map(([to, config]) => [to, config?.duration])).toEqual([[1, motion.duration.standard], [20, motion.duration.standard]]);
        }
        timing.mockRestore();
        reduced.mockRestore();
    });

    it('under Reduce Motion one reason cross-fades into the other, with no height change', async () => {
        const reduced = jest.spyOn(Reanimated, 'useReducedMotion').mockReturnValue(true);
        await render(two[1]!.draw(), { wrapper: wrap });
        await fireEvent.press(screen.getByTestId('one'));
        const before = fadingView(REASON);
        await fireEvent.press(screen.getByTestId('two'));
        expect(Object.keys(before.props.exiting({ currentHeight: 20 }).animations)).toEqual(['opacity']);
        if (Platform.OS === 'ios') expect(Object.keys(fadingView(OTHER).props.entering({ targetHeight: 20 }).animations)).toEqual(['opacity']);
        reduced.mockRestore();
    });

    it('without a lock the control still changes, with no lock line', async () => {
        const change = jest.fn();
        await render(<Switch value={false} onValueChange={change} label="Summarize" testID="ctl" />, { wrapper: wrap });
        await fireEvent.press(screen.getByTestId('ctl'));
        expect(change).toHaveBeenCalledWith(true);
        expect(screen.queryByTestId('ctl-reason')).toBeNull();
    });
});
