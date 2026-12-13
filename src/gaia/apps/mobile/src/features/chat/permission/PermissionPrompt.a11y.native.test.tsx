// Copyright(C) 2026 Advanced Micro Devices, Inc. All rights reserved.
// SPDX-License-Identifier: MIT

import { enMessages } from '@webui/i18n/locales/en';
import { render, screen } from '@testing-library/react-native';
import type { ReactNode } from 'react';
import { Platform } from 'react-native';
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

describeNative('permission card, screen reader', () => {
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
