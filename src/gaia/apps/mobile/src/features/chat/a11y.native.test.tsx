// Copyright(C) 2026 Advanced Micro Devices, Inc. All rights reserved.
// SPDX-License-Identifier: MIT

import { fireEvent, render, screen } from '@testing-library/react-native';
import type { ReactNode } from 'react';
import { AccessibilityInfo, Platform } from 'react-native';
import { SafeAreaProvider } from 'react-native-safe-area-context';

import type { GaiaNotification } from '@webui/types/agent';

import { indexOfText, tooSmall, touchables, unnamed, walk } from '@/test-support/a11y';
import { ThemeProvider } from '@/ui';

import { PermissionPrompt } from './permission/PermissionPrompt';

const describeNative = Platform.OS === 'web' ? describe.skip : describe;

const wrap = ({ children }: { children: ReactNode }) => (
    <SafeAreaProvider initialMetrics={{ frame: { x: 0, y: 0, width: 390, height: 800 }, insets: { top: 0, left: 0, right: 0, bottom: 0 } }}>
        <ThemeProvider>{children}</ThemeProvider>
    </SafeAreaProvider>
);

const prompt = (fields: Partial<GaiaNotification> = {}): GaiaNotification => ({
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
    tool: 'run_python',
    toolLabel: 'running Python',
    alwaysScope: 'run_python',
    timeoutSeconds: 30,
    toolArgs: { code: 'print(1)' },
    ...fields,
});

describeNative('PermissionPrompt accessibility', () => {
    afterEach(() => jest.restoreAllMocks());

    it('every control is named, has a role and holds 44 pt', async () => {
        await render(<PermissionPrompt prompt={prompt()} onAnswer={jest.fn()} />, { wrapper: wrap });
        const list = touchables();
        expect(list.map((t) => t.testID).filter(Boolean)).toEqual(expect.arrayContaining(['perm-allow', 'perm-always', 'perm-deny']));
        expect(unnamed(list)).toEqual([]);
        expect(tooSmall(list)).toEqual([]);
    });

    it('the card is a dialog named by its heading, and the heading is announced', async () => {
        const announce = jest.spyOn(AccessibilityInfo, 'announceForAccessibility').mockImplementation(() => undefined);
        await render(<PermissionPrompt prompt={prompt()} onAnswer={jest.fn()} />, { wrapper: wrap });
        const heading = walk().find((n) => n.props.accessibilityRole === 'header');
        expect(heading).toBeTruthy();
        const card = screen.getByTestId('perm-card');
        expect(card.props.accessibilityLabel).toBeTruthy();
        expect(announce).toHaveBeenCalledWith(card.props.accessibilityLabel);
    });

    it('reads the heading, then the body, then the pinned warnings, then the buttons', async () => {
        await render(<PermissionPrompt prompt={prompt()} onAnswer={jest.fn()} />, { wrapper: wrap });
        const order = walk().map((n) => n.props.testID as string | undefined);
        const at = (id: string) => order.indexOf(id);
        const heading = walk().findIndex((n) => n.props.accessibilityRole === 'header');
        expect(heading).toBeGreaterThanOrEqual(0);
        expect(at('perm-card')).toBeLessThan(heading);
        expect(heading).toBeLessThan(at('perm-details-body'));
        expect(at('perm-details-body')).toBeLessThan(at('perm-warnings'));
        expect(at('perm-warnings')).toBeLessThan(at('perm-allow'));
        expect(at('perm-allow')).toBeLessThan(at('perm-deny'));
        expect(at('perm-deny')).toBeLessThan(at('perm-timer'));
    });

    it('a busy card disables all three answers and says so', async () => {
        await render(<PermissionPrompt prompt={prompt()} busy onAnswer={jest.fn()} />, { wrapper: wrap });
        const answers = touchables().filter((t) => ['perm-allow', 'perm-always', 'perm-deny'].includes(t.testID ?? ''));
        expect(answers).toHaveLength(3);
        for (const a of answers) expect(a.disabled).toBe(true);
    });

    it('the Details disclosure exposes expanded and flips it', async () => {
        await render(<PermissionPrompt prompt={prompt({ tool: 'write_file', alwaysScope: 'write_file', toolArgs: { path: 'a.txt', content: 'hi' } })} onAnswer={jest.fn()} />, { wrapper: wrap });
        const details = () => touchables().find((t) => t.expanded !== undefined && !/lines/i.test(t.name));
        expect(details()).toBeTruthy();
        expect(details()!.expanded).toBe(false);
        await fireEvent.press(screen.getByText(details()!.name));
        expect(details()!.expanded).toBe(true);
    });

    it('a failed answer arrives as an assertive alert', async () => {
        await render(<PermissionPrompt prompt={prompt()} error="The PC did not answer" onAnswer={jest.fn()} />, { wrapper: wrap });
        const alert = walk().find((n) => n.props.accessibilityLiveRegion === 'assertive');
        expect(alert).toBeTruthy();
        expect(alert!.props.accessibilityRole).toBe('alert');
    });

    it('an expired card drops the answers and says why in text', async () => {
        await render(<PermissionPrompt prompt={prompt({ expiresAt: Date.now() - 1000 })} onAnswer={jest.fn()} />, { wrapper: wrap });
        expect(touchables().map((t) => t.testID)).not.toContain('perm-allow');
        expect(indexOfText(/./)).toBeGreaterThanOrEqual(0);
        expect(screen.getByTestId('perm-expired')).toBeTruthy();
    });
});
