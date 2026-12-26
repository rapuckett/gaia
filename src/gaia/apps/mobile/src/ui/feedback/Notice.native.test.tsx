// Copyright(C) 2026 Advanced Micro Devices, Inc. All rights reserved.
// SPDX-License-Identifier: MIT

import { render, screen } from '@testing-library/react-native';
import type { ReactElement, ReactNode } from 'react';
import { Platform, StyleSheet, type StyleProp, type ViewStyle } from 'react-native';
import { SafeAreaProvider } from 'react-native-safe-area-context';

import { atFontScale } from '@/test-support/fontScale';
import { Button, Notice, ThemeProvider } from '@/ui';
import { PRESSABLE_MIN_SIZE } from '../controls/Pressable';

const describeNative = Platform.OS === 'web' ? describe.skip : describe;

const wrap = ({ children }: { children: ReactNode }) => (
    <SafeAreaProvider initialMetrics={{ frame: { x: 0, y: 0, width: 390, height: 800 }, insets: { top: 0, left: 0, right: 0, bottom: 0 } }}>
        <ThemeProvider>{children}</ThemeProvider>
    </SafeAreaProvider>
);

function hasAccessibleAncestor(node: { parent: unknown; props: Record<string, unknown> } | null): boolean {
    for (let n = node?.parent as typeof node; n; n = n.parent as typeof node) {
        if (n.props.accessible === true) return true;
    }
    return false;
}

describeNative('Notice and VoiceOver', () => {
    it('keeps the dismiss button outside any accessible ancestor, and the text block readable as one element', async () => {
        const notice: ReactElement = <Notice tone="danger" message="Saved" onDismiss={() => {}} testID="n" />;
        await render(notice, { wrapper: wrap });
        expect(hasAccessibleAncestor(screen.getByLabelText('Dismiss') as never)).toBe(false);
        expect(screen.getByTestId('n').props.accessible).not.toBe(true);
        expect(screen.getByRole('alert')).toBeTruthy();
    });

    it('is one element when it has no buttons', async () => {
        await render(<Notice tone="warning" message="Careful" testID="n" />, { wrapper: wrap });
        expect(screen.getByTestId('n').props.accessible).toBe(true);
    });

    it('keeps buttons passed as children outside any accessible ancestor', async () => {
        await render(
            <Notice tone="info" message="Pasted" testID="n">
                <Button label="Attach" onPress={() => {}} />
                <Button label="Keep" onPress={() => {}} />
            </Notice>,
            { wrapper: wrap },
        );
        expect(screen.getByTestId('n').props.accessible).not.toBe(true);
        expect(hasAccessibleAncestor(screen.getByRole('button', { name: 'Attach' }) as never)).toBe(false);
        expect(hasAccessibleAncestor(screen.getByRole('button', { name: 'Keep' }) as never)).toBe(false);
    });

    it('keeps a status notice polite instead of an assertive alert', async () => {
        await render(<Notice tone="warning" message="Heads up" role="status" testID="n" />, { wrapper: wrap });
        expect(screen.getByTestId('n').props.accessibilityLiveRegion).toBe('polite');
        expect(screen.queryByRole('alert')).toBeNull();
    });

    it('draws a full hairline border instead of a side rail, with its action as a bordered button', async () => {
        await render(<Notice tone="danger" message="Offline" action={{ label: 'Check again', onPress: () => {} }} testID="n" />, { wrapper: wrap });
        const style = StyleSheet.flatten(screen.getByTestId('n').props.style);
        expect(style.borderStartWidth).toBeUndefined();
        expect(style.borderWidth).toBe(1);
        const button = screen.getByRole('button', { name: 'Check again' });
        expect(StyleSheet.flatten(button.props.style).minHeight).toBe(48);
    });
});

describeNative('Notice at the largest text sizes', () => {
    afterEach(() => jest.restoreAllMocks());

    const at = async (fontScale: number, notice: ReactElement) => {
        atFontScale(fontScale);
        await render(notice, { wrapper: wrap });
    };
    type Node = { parent: Node | null; props: { style?: StyleProp<ViewStyle> } };
    const holds = (node: Node, target: Node): boolean => {
        for (let n: Node | null = target; n; n = n.parent) if (n === node) return true;
        return false;
    };
    const notice = <Notice tone="info" message="Saved" onDismiss={() => {}} />;
    const styleOf = (node: Node) => StyleSheet.flatten(node.props.style) ?? {};
    const close = () => screen.getByLabelText('Dismiss') as unknown as Node;
    const up = (from: Node, match: (style: ViewStyle) => boolean) => {
        let n: Node | null = from;
        while (n && !match(styleOf(n))) n = n.parent;
        return n;
    };

    it('puts the close button on a row above the words from 1.6', async () => {
        await at(1.6, notice);
        const corner = up(close(), (s) => s.position === 'absolute')!;
        expect(styleOf(corner)).toEqual({ position: 'absolute', top: 0, end: 0 });
        // The row kept free for it is as tall as its target, so the words start below it.
        const column = corner.parent!;
        expect(holds(column, screen.getByText('Saved') as unknown as Node)).toBe(true);
        expect(JSON.stringify(screen.toJSON())).toContain(`"minHeight":${PRESSABLE_MIN_SIZE},"alignItems":"flex-start"`);
    });

    it('keeps the close button beside the words below 1.6', async () => {
        await at(1.59, notice);
        expect(up(close(), (s) => s.position === 'absolute')).toBeNull();
        expect(holds(up(close(), (s) => s.flexDirection === 'row')!, screen.getByText('Saved') as unknown as Node)).toBe(true);
    });

    it.each([1, 3.1])('reads the words, then the buttons, then the close button at text size %s', async (scale) => {
        await at(
            scale,
            <Notice tone="info" message="Saved" action={{ label: 'Check again', onPress: () => {} }} onDismiss={() => {}}>
                <Button label="Attach" onPress={() => {}} />
            </Notice>,
        );
        const tree = JSON.stringify(screen.toJSON());
        const places = ['"Saved"', '"Attach"', '"Check again"', '"Dismiss"'].map((word) => tree.indexOf(word));
        expect(places.every((place) => place >= 0)).toBe(true);
        expect([...places].sort((x, y) => x - y)).toEqual(places);
    });

    it('caps the title as other titles are, so a long word in it is not split', async () => {
        await at(3.1, <Notice tone="danger" title="Something went wrong" message="Saved" />);
        expect(screen.getByText('Something went wrong').props.maxFontSizeMultiplier).toBe(2);
        expect(screen.getByText('Saved').props.maxFontSizeMultiplier).toBeUndefined();
    });

    it('adds no row to a notice with nothing to close', async () => {
        await at(3.1, <Notice tone="info" message="Saved" />);
        let n = screen.getByText('Saved') as unknown as Node;
        while (StyleSheet.flatten(n.props.style)?.flexDirection !== 'row') n = n.parent!;
        expect(screen.getAllByText('Saved')).toHaveLength(1);
        expect(StyleSheet.flatten(n.props.style)?.alignItems).toBe('flex-start');
    });
});
