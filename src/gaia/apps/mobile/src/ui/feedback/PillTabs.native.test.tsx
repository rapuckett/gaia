// Copyright(C) 2026 Advanced Micro Devices, Inc. All rights reserved.
// SPDX-License-Identifier: MIT

import { fireEvent, render, screen } from '@testing-library/react-native';
import type { LucideIcon } from 'lucide-react-native';
import { Platform, Text as RNText } from 'react-native';
import { SafeAreaProvider } from 'react-native-safe-area-context';
import type { ReactNode } from 'react';

import { PillTabs, ThemeProvider, useTheme } from '@/ui';
import { toneColor } from '@/ui/theme/tone';

const describeNative = Platform.OS === 'web' ? describe.skip : describe;

const wrap = ({ children }: { children: ReactNode }) => (
    <SafeAreaProvider initialMetrics={{ frame: { x: 0, y: 0, width: 390, height: 800 }, insets: { top: 0, left: 0, right: 0, bottom: 0 } }}>
        <ThemeProvider>{children}</ThemeProvider>
    </SafeAreaProvider>
);

describeNative('PillTabs', () => {
    it('lays every tab in one horizontal scroller and marks the chosen one', async () => {
        const tabs = ['local', 'fireworks', 'amd'].map((value) => ({ value, label: value }));
        await render(<PillTabs tabs={tabs} value="fireworks" onChange={() => {}} testID="tabs" />, { wrapper: wrap });
        const scroller = screen.getByTestId('tabs');
        expect(scroller.props.horizontal).toBe(true);
        for (const t of tabs) expect(screen.getByTestId(`tabs-${t.value}`)).toBeOnTheScreen();
        expect(screen.getByRole('radio', { name: 'fireworks', checked: true })).toBeOnTheScreen();
        expect(screen.getByRole('radio', { name: 'local', checked: false })).toBeOnTheScreen();
        expect(screen.queryByTestId('tabs-fade')).toBeNull();
    });

    it('fades the leading edge only once scrolled away from the start, and keeps the end fade', async () => {
        const tabs = ['local', 'fireworks', 'amd'].map((value) => ({ value, label: value }));
        await render(<PillTabs tabs={tabs} value="local" onChange={() => {}} testID="tabs" />, { wrapper: wrap });
        const scroller = screen.getByTestId('tabs');
        await fireEvent(scroller, 'layout', { nativeEvent: { layout: { width: 300, height: 40, x: 0, y: 0 } } });
        await fireEvent(scroller, 'contentSizeChange', 500, 40);
        expect(screen.queryByTestId('tabs-fade-start')).toBeNull();
        expect(screen.getByTestId('tabs-fade')).toBeOnTheScreen();
        await fireEvent.scroll(scroller, { nativeEvent: { contentOffset: { x: 60, y: 0 } } });
        expect(screen.getByTestId('tabs-fade-start')).toBeOnTheScreen();
        expect(screen.getByTestId('tabs-fade')).toBeOnTheScreen();
        await fireEvent.scroll(scroller, { nativeEvent: { contentOffset: { x: 200, y: 0 } } });
        expect(screen.queryByTestId('tabs-fade')).toBeNull();
    });

    it('keeps each tab icon hue when the selection changes, and leaves hueless tabs alone', async () => {
        const glyph = (name: string) => (({ color }: { color?: string }) => <RNText testID={`glyph-${name}`}>{color}</RNText>) as unknown as LucideIcon;
        const tabs = [
            { value: 'local', label: 'local', icon: glyph('local'), hue: 'teal' as const },
            { value: 'cloud', label: 'cloud', icon: glyph('cloud'), hue: 'violet' as const },
            { value: 'plain', label: 'plain', icon: glyph('plain') },
        ];
        const colorOf = (n: string) => screen.getByTestId(`glyph-${n}`).props.children;
        const read = () => tabs.map((t) => colorOf(t.value));
        let colors!: ReturnType<typeof useTheme>['colors'];
        const Probe = () => {
            colors = useTheme().colors;
            return null;
        };
        const view = await render(<><Probe /><PillTabs tabs={tabs} value="local" onChange={() => {}} testID="tabs" /></>, { wrapper: wrap });
        const before = read();
        await view.rerender(<PillTabs tabs={tabs} value="cloud" onChange={() => {}} testID="tabs" />);
        expect(read()).toEqual(before);
        expect(new Set(before).size).toBe(3);
        expect(before[0]).toBe(colors.hueTeal);
        expect(before[1]).toBe(colors.hueViolet);
        expect(before[2]).toBe(toneColor(colors, 'secondary'));
    });
});
