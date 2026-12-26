// Copyright(C) 2026 Advanced Micro Devices, Inc. All rights reserved.
// SPDX-License-Identifier: MIT

import { enMessages } from '@webui/i18n/locales/en';
import { fireEvent, render, screen } from '@testing-library/react-native';
import { useState, type ReactNode } from 'react';
import { Dimensions, Platform } from 'react-native';
import { SafeAreaProvider } from 'react-native-safe-area-context';

import type { GaiaNotification } from '@webui/types/agent';

import { ThemeProvider } from '@/ui';
import { SheetHost } from '@/ui/overlays/SheetHost';

import { PermissionPrompt } from './PermissionPrompt';

const describeNative = Platform.OS === 'web' ? describe.skip : describe;

const PROMPT: GaiaNotification = {
    id: 'p1',
    type: 'permission_request',
    agentId: 'gaia',
    agentName: 'GAIA',
    title: '',
    message: '',
    timestamp: 0,
    read: false,
    dismissed: false,
    priority: 'high',
    timeoutSeconds: 600,
    tool: 'bash_execute',
    alwaysScope: 'bash_execute:cmd:git status',
};

function mount(everywhere: boolean) {
    const wrapper = ({ children }: { children: ReactNode }) => (
        <SafeAreaProvider initialMetrics={{ frame: { x: 0, y: 0, width: 390, height: 844 }, insets: { top: 0, left: 0, right: 0, bottom: 0 } }}>
            <ThemeProvider>
                <SheetHost>{children}</SheetHost>
            </ThemeProvider>
        </SafeAreaProvider>
    );
    return render(<PermissionPrompt prompt={PROMPT} repeats={1} everywhere={everywhere} onEverywhere={() => {}} onAnswer={() => {}} />, { wrapper });
}

function accessibleAncestors(node: { parent: unknown; props: Record<string, unknown> }): number {
    let n = 0;
    for (let up = node.parent as typeof node | null; up; up = up.parent as typeof node | null) if (up.props.accessible === true) n += 1;
    return n;
}

function within(node: { parent: unknown; props: Record<string, unknown> }, testID: string): boolean {
    for (let up = node.parent as typeof node | null; up; up = up.parent as typeof node | null) if (up.props.testID === testID) return true;
    return false;
}

let saved: ReturnType<typeof Dimensions.get>;
const setHeight = (height: number) => Dimensions.set({ window: { ...saved, width: 375, height, fontScale: 1 } });
beforeAll(() => {
    saved = Dimensions.get('window');
});
afterEach(() => Dimensions.set({ window: saved }));

describeNative.each([
    ['regular height', 844],
    ['compact height', 568],
])('permission card, screen reader, at %s', (_name, height) => {
    beforeEach(() => setHeight(height));

    it('exposes Keep for every chat as a checkbox with its checked state', async () => {
        await mount(true);
        const box = screen.getByRole('checkbox', { name: enMessages['prompt.everywhere'] });
        expect(box.props.accessible).not.toBe(false);
        expect(box.props['aria-checked'] ?? box.props.accessibilityState?.checked).toBe(true);
        expect(accessibleAncestors(box as never)).toBe(0);
    });

    it('reports it unchecked', async () => {
        await mount(false);
        expect(screen.getByRole('checkbox', { name: enMessages['prompt.everywhere'], checked: false })).toBeTruthy();
    });
});

function Stateful() {
    const [everywhere, setEverywhere] = useState(false);
    return <PermissionPrompt prompt={PROMPT} repeats={1} everywhere={everywhere} onEverywhere={setEverywhere} onAnswer={() => {}} />;
}

describeNative.each([
    ['regular height', 844],
    ['compact height', 568],
])('permission card, where Keep for every chat sits, at %s', (_name, height) => {
    const wrapper = ({ children }: { children: ReactNode }) => (
        <SafeAreaProvider initialMetrics={{ frame: { x: 0, y: 0, width: 375, height }, insets: { top: 0, left: 0, right: 0, bottom: 0 } }}>
            <ThemeProvider>
                <SheetHost>{children}</SheetHost>
            </ThemeProvider>
        </SafeAreaProvider>
    );
    const order = () => [...JSON.stringify(screen.toJSON()).matchAll(/"testID":"(perm-allow|perm-always|perm-everywhere|perm-deny)"/g)].map((m) => m[1]);

    it('is directly under Always allow, before Deny, ticked or not', async () => {
        setHeight(height);
        await render(<Stateful />, { wrapper });
        const wanted = ['perm-allow', 'perm-always', 'perm-everywhere', 'perm-deny'];
        expect(order()).toEqual(wanted);
        expect(within(screen.getByTestId('perm-everywhere') as never, 'perm-answers')).toBe(true);
        await fireEvent.press(screen.getByTestId('perm-everywhere'));
        expect(order()).toEqual(wanted);
    });

    it('draws both wordings of Always allow for its height, ticked or not', async () => {
        setHeight(height);
        await render(<Stateful />, { wrapper });
        const room = () => JSON.stringify(screen.getByTestId('perm-always-room', { includeHiddenElements: true }), (key, value) => (key === 'parent' || key === '_fiber' ? undefined : value));
        const words = () => screen.getByTestId('perm-always-room', { includeHiddenElements: true }).children.length;
        expect(words()).toBe(2);
        const before = room();
        await fireEvent.press(screen.getByTestId('perm-everywhere'));
        expect(room()).toBe(before);
    });

    it('makes Always allow as tall as the longer of the two', async () => {
        setHeight(height);
        await render(<Stateful />, { wrapper });
        const [shorter, longer] = screen.getByTestId('perm-always-room', { includeHiddenElements: true }).children as never[];
        await fireEvent(shorter, 'layout', { nativeEvent: { layout: { x: 0, y: 0, width: 300, height: 68 } } });
        await fireEvent(longer, 'layout', { nativeEvent: { layout: { x: 0, y: 0, width: 300, height: 88 } } });
        expect(JSON.stringify(screen.toJSON())).toContain('"minHeight":88');
    });

    it("is not there for a connector's tool, whose answer stays in this chat", async () => {
        setHeight(height);
        const connector = { ...PROMPT, tool: 'mcp_tides_tide_height', mcpServer: 'tides', mcpTool: 'tide_height', alwaysScope: 'tide_height (tides)' };
        await render(<PermissionPrompt prompt={connector} everywhere onEverywhere={() => {}} onAnswer={() => {}} />, { wrapper });
        expect(screen.getByTestId('perm-always')).toBeTruthy();
        expect(screen.queryByTestId('perm-everywhere')).toBeNull();
    });
});
