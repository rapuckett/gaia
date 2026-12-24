// Copyright(C) 2026 Advanced Micro Devices, Inc. All rights reserved.
// SPDX-License-Identifier: MIT

import { render, screen } from '@testing-library/react-native';
import { Platform, StyleSheet } from 'react-native';
import { SafeAreaProvider } from 'react-native-safe-area-context';

import { CalmFailures, ErrorState, Notice, ThemeProvider } from '@/ui';

jest.mock('lucide-react-native', () => {
    const { createElement } = jest.requireActual('react');
    return new Proxy({ __esModule: true }, {
        get: (own, name) => (name in own ? Reflect.get(own, name) : ({ color }: { color?: string }) => createElement('Glyph', { testID: `icon-${String(name)}`, style: { color } })),
    });
});

const describeNative = Platform.OS === 'web' ? describe.skip : describe;

const show = (on: boolean) =>
    render(
        <SafeAreaProvider initialMetrics={{ frame: { x: 0, y: 0, width: 390, height: 800 }, insets: { top: 0, left: 0, right: 0, bottom: 0 } }}>
            <ThemeProvider>
                <CalmFailures on={on}>
                    <Notice tone="danger" message="Copy failed" testID="n" />
                    <ErrorState title="Not loaded" />
                </CalmFailures>
            </ThemeProvider>
        </SafeAreaProvider>,
    );

const look = () => ({
    icons: screen.getAllByTestId(/^icon-/, { includeHiddenElements: true }).map((i) => i.props.testID),
    alerts: screen.getAllByRole('alert').length,
    colors: [screen.getByTestId('n'), ...screen.getAllByTestId(/^icon-/, { includeHiddenElements: true })].map((n) => {
        const { backgroundColor, color } = StyleSheet.flatten(n.props.style);
        return backgroundColor ?? color;
    }),
});

describeNative('CalmFailures', () => {
    it('changes a failure\'s color only: the alert icon stays, and it is still announced', async () => {
        await show(false);
        const red = look();
        await screen.unmount();
        await show(true);
        const calm = look();
        expect(calm.icons).toEqual(['icon-CircleAlert', 'icon-CircleAlert']);
        expect(calm.icons).toEqual(red.icons);
        expect(calm.alerts).toBe(red.alerts);
        calm.colors.forEach((color, i) => expect(color).not.toBe(red.colors[i]));
    });
});
