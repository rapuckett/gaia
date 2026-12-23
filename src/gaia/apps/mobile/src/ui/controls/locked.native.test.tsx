// Copyright(C) 2026 Advanced Micro Devices, Inc. All rights reserved.
// SPDX-License-Identifier: MIT

import { act, fireEvent, render, renderHook, screen } from '@testing-library/react-native';
import type { ReactNode } from 'react';
import { AccessibilityInfo, Platform, StyleSheet } from 'react-native';
import { SafeAreaProvider } from 'react-native-safe-area-context';

import { Button, ChoiceList, PillTabs, Switch, ThemeProvider, useTheme } from '@/ui';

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

    it.each(controls)('$name: a tapped reason is one polite live region, with no separate announcement', async ({ id, mount }) => {
        const announce = jest.spyOn(AccessibilityInfo, 'announceForAccessibility').mockImplementation(() => undefined);
        announce.mockClear();
        await render(mount(jest.fn()), { wrapper: wrap });
        await fireEvent.press(screen.getByTestId(id));
        const regions: string[] = [];
        for (let node = screen.getByText(REASON) as { props: { accessibilityLiveRegion?: string }; parent: unknown } | null; node; node = node.parent as typeof node) {
            if (node.props.accessibilityLiveRegion) regions.push(node.props.accessibilityLiveRegion);
        }
        expect(regions).toEqual(['polite']);
        expect(announce).not.toHaveBeenCalled();
        announce.mockRestore();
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

    it('without a lock the control still changes, with no lock line', async () => {
        const change = jest.fn();
        await render(<Switch value={false} onValueChange={change} label="Summarize" testID="ctl" />, { wrapper: wrap });
        await fireEvent.press(screen.getByTestId('ctl'));
        expect(change).toHaveBeenCalledWith(true);
        expect(screen.queryByTestId('ctl-reason')).toBeNull();
    });
});
