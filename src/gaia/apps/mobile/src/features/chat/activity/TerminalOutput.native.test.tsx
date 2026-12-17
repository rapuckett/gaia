// Copyright(C) 2026 Advanced Micro Devices, Inc. All rights reserved.
// SPDX-License-Identifier: MIT

import { fireEvent, render, screen } from '@testing-library/react-native';
import * as Clipboard from 'expo-clipboard';
import { Platform, StyleSheet } from 'react-native';

import { translator } from '@/i18n/useT';
import { ThemeProvider } from '@/ui';

import { PolicyAlert } from './PolicyAlert';
import { TerminalOutput } from './TerminalOutput';

jest.mock('expo-clipboard', () => ({ setStringAsync: jest.fn(() => Promise.resolve(true)) }));

const t = translator('en');
const describeNative = Platform.OS === 'web' ? describe.skip : describe;

describeNative('Terminal header', () => {
    it('keeps the exit badge on one line at its full width', async () => {
        await render(
            <ThemeProvider>
                <TerminalOutput output={{ command: 'false', stdout: 'x', stderr: '', returnCode: 2, truncated: false } as never} />
            </ThemeProvider>,
        );
        const badge = screen.getByTestId('terminal-exit');
        expect(StyleSheet.flatten(badge.props.style)).toMatchObject({ flexShrink: 0 });
    });

    it('gives the title the free width, so the gloss wraps whole words', async () => {
        await render(
            <ThemeProvider>
                <TerminalOutput output={{ command: 'false', stdout: 'x', stderr: '', returnCode: 2, truncated: false } as never} />
            </ThemeProvider>,
        );
        expect(StyleSheet.flatten(screen.getByTestId('terminal-title').props.style)).toMatchObject({ flex: 1, minWidth: 0 });
    });
});

describeNative('what a command printed', () => {
    it('is copied whole, output and errors, as shown', async () => {
        await render(<TerminalOutput output={{ command: 'make', stdout: 'built a.o', stderr: 'b.c: error', returnCode: 1 }} />, { wrapper: ThemeProvider });
        await fireEvent.press(screen.getByLabelText(t('activity.copyOutputAria')));
        expect(Clipboard.setStringAsync).toHaveBeenCalledWith('built a.o\nb.c: error');
    });
});

describeNative('a call the policy blocked', () => {
    it('says so in words, not as BLOCK', async () => {
        const step = { id: 1, type: 'policy_alert', label: 'x', tool: 'run', decision: 'BLOCK', reason: 'No shell.', timestamp: 1 } as const;
        await render(<PolicyAlert step={step} />, { wrapper: ThemeProvider });
        expect(screen.getByText(t('activity.blocked'))).toBeTruthy();
        expect(screen.queryByText('BLOCK')).toBeNull();
    });
});
