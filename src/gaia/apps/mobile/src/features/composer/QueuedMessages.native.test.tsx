// Copyright(C) 2026 Advanced Micro Devices, Inc. All rights reserved.
// SPDX-License-Identifier: MIT

import { render, screen, within } from '@testing-library/react-native';
import type { ReactNode } from 'react';
import { Platform } from 'react-native';
import { SafeAreaProvider } from 'react-native-safe-area-context';

import { translator } from '@/i18n/useT';
import { ThemeProvider } from '@/ui';

import type { HeldMessage } from './composerQueue';
import { QueuedMessages } from './QueuedMessages';

const describeNative = Platform.OS === 'web' ? describe.skip : describe;
const t = translator('en');

const wrap = ({ children }: { children: ReactNode }) => (
    <SafeAreaProvider initialMetrics={{ frame: { x: 0, y: 0, width: 375, height: 667 }, insets: { top: 0, left: 0, right: 0, bottom: 0 } }}>
        <ThemeProvider>{children}</ThemeProvider>
    </SafeAreaProvider>
);

const items: HeldMessage[] = [
    { id: 1, text: 'Also check the budget sheet', state: 'queued' },
    { id: 2, text: 'Then email me the summary', state: 'failed', error: 'Network request failed' },
];

describeNative('queued message cards', () => {
    it('puts the status and its action button in one row under the message text', async () => {
        await render(<QueuedMessages items={items} replying onRemove={jest.fn()} onRetry={jest.fn()} onSteer={jest.fn()} />, { wrapper: wrap });
        const queued = within(screen.getByTestId('queued-status-row-1'));
        expect(queued.getByText(t('queue.queued'))).toBeTruthy();
        expect(queued.getByTestId('queued-steer-1')).toBeTruthy();
        const failed = within(screen.getByTestId('queued-status-row-2'));
        expect(failed.getByText(t('queue.notSentBare'))).toBeTruthy();
        expect(failed.getByTestId('queued-retry-2')).toBeTruthy();
        expect(within(screen.getByTestId('queued-2')).getByText('Network request failed')).toBeTruthy();
    });
});
