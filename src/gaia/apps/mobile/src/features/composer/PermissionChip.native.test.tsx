// Copyright(C) 2026 Advanced Micro Devices, Inc. All rights reserved.
// SPDX-License-Identifier: MIT

import { fireEvent, render, screen } from '@testing-library/react-native';
import { Platform } from 'react-native';
import { SafeAreaProvider } from 'react-native-safe-area-context';

import { usePcReachStore } from '@/state/pcReach';
import { ThemeProvider } from '@/ui';
import { SheetHost } from '@/ui/overlays/SheetHost';

import { PermissionChip } from './PermissionChip';

const describeNative = Platform.OS === 'web' ? describe.skip : describe;

describeNative('PermissionChip', () => {
    it('declares that it opens a menu, so a screen reader and the shot tool do not treat it as a disclosure', async () => {
        await render(
            <ThemeProvider>
                <PermissionChip mode="ask" onChange={() => undefined} />
            </ThemeProvider>,
        );
        const chip = screen.getByTestId('permission-chip');
        expect(chip.props['aria-haspopup']).toBe('menu');
    });

    const chipOf = async (props: { mode: 'ask' | 'auto' | 'full_access' | null; readFailed?: boolean }) => {
        await render(
            <ThemeProvider>
                <PermissionChip {...props} onChange={() => undefined} />
            </ThemeProvider>,
        );
        return screen.getByTestId('permission-chip');
    };

    it('is found by the desktop\'s accessible name', async () => {
        await chipOf({ mode: 'ask' });
        expect(screen.getByRole('button', { name: /^Permission mode: .+/ })).toBeTruthy();
    });

    it('claims no mode and never stays "Checking…" while the PC is away, and says why on tap', async () => {
        usePcReachStore.setState({ reach: 'unreachable' });
        try {
            await render(
                <SafeAreaProvider initialMetrics={{ frame: { x: 0, y: 0, width: 390, height: 800 }, insets: { top: 0, left: 0, right: 0, bottom: 0 } }}>
                    <ThemeProvider>
                        <SheetHost>
                            <PermissionChip mode={null} onChange={() => undefined} />
                        </SheetHost>
                    </ThemeProvider>
                </SafeAreaProvider>,
            );
            expect(screen.queryByText('Checking…')).toBeNull();
            expect(screen.queryByText('Ask')).toBeNull();
            await fireEvent.press(screen.getByTestId('permission-chip'));
            expect(await screen.findByText('You can change this when your PC is back.')).toBeTruthy();
            expect(screen.queryByTestId('permission-ask')).toBeNull();
        } finally {
            usePcReachStore.setState({ reach: 'answered' });
        }
    });

    it('says it is checking while the saved mode is unread, not Ask', async () => {
        const chip = await chipOf({ mode: null });
        expect(screen.getByText('Checking…')).toBeTruthy();
        expect(screen.queryByText('Ask')).toBeNull();
        expect(chip.props['aria-label'] ?? chip.props.accessibilityLabel).toBe('Permission mode: Checking…');
    });

    it('says unknown when the read failed', async () => {
        const chip = await chipOf({ mode: null, readFailed: true });
        expect(screen.getByText('Unknown')).toBeTruthy();
        expect(chip.props['aria-label'] ?? chip.props.accessibilityLabel).toBe('Permission mode: Unknown');
    });

    it('shows a lasting full-access grant apart from asking each time', async () => {
        const ask = await chipOf({ mode: 'ask' });
        const askLabel = ask.props['aria-label'] ?? ask.props.accessibilityLabel;
        expect(screen.getByText('Ask')).toBeTruthy();
        await screen.unmount();
        const full = await chipOf({ mode: 'full_access' });
        expect(screen.getByText('Full access')).toBeTruthy();
        expect(full.props['aria-label'] ?? full.props.accessibilityLabel).not.toBe(askLabel);
    });

    it('shows Auto by name, apart from Ask', async () => {
        const chip = await chipOf({ mode: 'auto' });
        expect(screen.getByText('Auto')).toBeTruthy();
        expect(chip.props['aria-label'] ?? chip.props.accessibilityLabel).toBe('Permission mode: auto');
    });

    it('lists Ask, Auto, Workspace and Full access in that order with Auto selected, and choosing Auto sends it without a confirm', async () => {
        const onChange = jest.fn();
        await render(
            <SafeAreaProvider initialMetrics={{ frame: { x: 0, y: 0, width: 390, height: 800 }, insets: { top: 0, left: 0, right: 0, bottom: 0 } }}>
              <ThemeProvider>
                <SheetHost><PermissionChip mode="auto" onChange={onChange} initialOpen /></SheetHost>
              </ThemeProvider>
            </SafeAreaProvider>,
        );
        const ids = screen.getAllByTestId(/^permission-(ask|auto|workspace|full_access)$/).map((r) => r.props.testID);
        expect(ids).toEqual(['permission-ask', 'permission-auto', 'permission-workspace', 'permission-full_access']);
        expect(screen.getByTestId('permission-auto').props.accessibilityState?.selected ?? screen.getByTestId('permission-auto').props['aria-selected']).toBe(true);
        await fireEvent.press(screen.getByTestId('permission-auto'));
        expect(onChange).toHaveBeenLastCalledWith('auto');
        expect(screen.queryByTestId('permission-confirm')).toBeNull();
    });

    it('says Auto starts from the next step while a question waits', async () => {
        await render(
            <SafeAreaProvider initialMetrics={{ frame: { x: 0, y: 0, width: 390, height: 800 }, insets: { top: 0, left: 0, right: 0, bottom: 0 } }}>
              <ThemeProvider>
                <SheetHost><PermissionChip mode="auto" onChange={() => undefined} initialOpen promptWaiting /></SheetHost>
              </ThemeProvider>
            </SafeAreaProvider>,
        );
        expect(screen.getByTestId('permission-pending')).toHaveTextContent(/Auto starts from the next step/);
    });
});
