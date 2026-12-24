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

describeNative('permission card, where Keep for every chat sits', () => {
    it('is inside Show details on a compact window, and Deny stays in the card', async () => {
        setHeight(568);
        await mount(false);
        const box = screen.getByTestId('perm-everywhere');
        expect(within(box as never, 'perm-details-body')).toBe(true);
        expect(screen.queryByTestId('perm-modal')).toBeNull();
        expect(within(screen.getByTestId('perm-deny') as never, 'perm-card')).toBe(true);
        expect(within(screen.getByTestId('perm-deny') as never, 'perm-modal-bar')).toBe(false);
    });

    it('stays beside the answers on a regular window', async () => {
        setHeight(844);
        await mount(false);
        const box = screen.getByTestId('perm-everywhere');
        expect(within(box as never, 'perm-details-body')).toBe(false);
        expect(within(box as never, 'perm-answers')).toBe(true);
    });
});

function Stateful() {
    const [everywhere, setEverywhere] = useState(false);
    return <PermissionPrompt prompt={PROMPT} repeats={1} everywhere={everywhere} onEverywhere={setEverywhere} onAnswer={() => {}} />;
}

describeNative('permission card, the cue for a ticked Keep for every chat', () => {
    const wrapper = ({ children }: { children: ReactNode }) => (
        <SafeAreaProvider initialMetrics={{ frame: { x: 0, y: 0, width: 375, height: 667 }, insets: { top: 0, left: 0, right: 0, bottom: 0 } }}>
            <ThemeProvider>
                <SheetHost>{children}</SheetHost>
            </ThemeProvider>
        </SafeAreaProvider>
    );

    it('shows above Allow once on a compact window once it is ticked, and hides when unticked', async () => {
        setHeight(568);
        await render(<Stateful />, { wrapper });
        expect(screen.queryByTestId('perm-kept-cue')).toBeNull();
        await fireEvent.press(screen.getByTestId('perm-everywhere'));
        const cue = screen.getByTestId('perm-kept-cue');
        expect(JSON.stringify(screen.toJSON())).toContain(enMessages['mobileApp.approval.keptEverywhere']);
        expect(within(cue as never, 'perm-answers')).toBe(true);
        const json = JSON.stringify(screen.toJSON());
        expect(json.indexOf('perm-kept-cue')).toBeLessThan(json.indexOf('perm-allow'));
        await fireEvent.press(screen.getByTestId('perm-everywhere'));
        expect(screen.queryByTestId('perm-kept-cue')).toBeNull();
    });

    it("never renders for a connector's tool, whose answer stays in this chat", async () => {
        setHeight(568);
        const connector = { ...PROMPT, tool: 'mcp_tides_tide_height', mcpServer: 'tides', mcpTool: 'tide_height', alwaysScope: 'tide_height (tides)' };
        await render(<PermissionPrompt prompt={connector} everywhere onEverywhere={() => {}} onAnswer={() => {}} />, { wrapper });
        expect(screen.getByTestId('perm-always')).toBeTruthy();
        expect(screen.queryByTestId('perm-kept-cue')).toBeNull();
        expect(screen.queryByTestId('perm-everywhere')).toBeNull();
    });

    it('never renders on a regular window, where Keep sits in the card', async () => {
        setHeight(844);
        await render(<Stateful />, { wrapper });
        await fireEvent.press(screen.getByTestId('perm-everywhere'));
        expect(screen.queryByTestId('perm-kept-cue')).toBeNull();
    });
});
