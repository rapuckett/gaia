// Copyright(C) 2026 Advanced Micro Devices, Inc. All rights reserved.
// SPDX-License-Identifier: MIT

import { render, screen } from '@testing-library/react-native';
import type { ReactElement, ReactNode } from 'react';
import { Platform, StyleSheet, type StyleProp, type ViewStyle } from 'react-native';
import { SafeAreaProvider } from 'react-native-safe-area-context';

import { atFontScale } from '@/test-support/fontScale';
import { Button, Notice, ThemeProvider } from '@/ui';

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
    const rows = () => {
        const close = screen.getByLabelText('Dismiss') as unknown as Node;
        const words = screen.getByText('Saved') as unknown as Node;
        let row: Node = close;
        while (StyleSheet.flatten(row.props.style)?.flexDirection !== 'row') row = row.parent!;
        return { row, words };
    };
    const notice = <Notice tone="info" message="Saved" onDismiss={() => {}} />;

    it('puts the close button on a row above the words from 1.6', async () => {
        await at(1.6, notice);
        const { row, words } = rows();
        expect(holds(row, words)).toBe(false);
        expect(StyleSheet.flatten(row.props.style)?.justifyContent).toBe('space-between');
    });

    it('keeps the close button beside the words below 1.6', async () => {
        await at(1.59, notice);
        const { row, words } = rows();
        expect(holds(row, words)).toBe(true);
    });

    it('adds no row to a notice with nothing to close', async () => {
        await at(3.1, <Notice tone="info" message="Saved" />);
        let n = screen.getByText('Saved') as unknown as Node;
        while (StyleSheet.flatten(n.props.style)?.flexDirection !== 'row') n = n.parent!;
        expect(screen.getAllByText('Saved')).toHaveLength(1);
        expect(StyleSheet.flatten(n.props.style)?.alignItems).toBe('flex-start');
    });
});
