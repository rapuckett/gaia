// Copyright(C) 2026 Advanced Micro Devices, Inc. All rights reserved.
// SPDX-License-Identifier: MIT

import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { fireEvent, render, screen } from '@testing-library/react-native';
import { StyleSheet } from 'react-native';
import { SafeAreaProvider } from 'react-native-safe-area-context';

import { failureLine } from '@webui/voice/turnTap.core';

import { GaiaUnreachableError } from '@/api/errors';
import { createFakeClient } from '@/api/fake';
import { GaiaClientProvider } from '@/data';
import { translator } from '@/i18n/useT';
import { Notice, ThemeProvider } from '@/ui';

import { chatErrorInfo } from './chatErrors';
import { TailIssues } from './ReplyErrors';
import { buildTail, type TurnTail } from './tailState';
import { TurnTail as Tail } from './TurnTail';

const mockOpen = jest.fn();
jest.mock('@/features/notifications/openPolicyReceipts', () => ({ openPolicyReceipts: (id?: string) => mockOpen(id) }));

const t = translator('en');
const tail = (patch: Partial<TurnTail>): TurnTail => ({ live: false, text: '', events: [], replyId: null, canTryAgain: false, canContinue: false, ...patch });

const mount = (value: TurnTail) =>
    render(
        <SafeAreaProvider initialMetrics={{ frame: { x: 0, y: 0, width: 390, height: 800 }, insets: { top: 0, left: 0, right: 0, bottom: 0 } }}>
            <ThemeProvider>
                <TailIssues tail={value} local={false} />
            </ThemeProvider>
        </SafeAreaProvider>,
    );

describe('TailIssues', () => {
    it('a blocked tool with a receipt offers View receipt, which opens the policy alerts at that receipt', async () => {
        await mount(tail({ policyAlert: { tool: 'delete_file', receiptId: 'r1', seq: 1 } }));
        fireEvent.press(screen.getByText(t('chat.policyViewReceipt')));
        expect(mockOpen).toHaveBeenCalledWith('r1');
    });

    it('a blocked tool without a receipt says it is unavailable', async () => {
        await mount(tail({ policyAlert: { tool: 'delete_file', seq: 1 } }));
        expect(screen.getByText(t('activity.policy.receiptUnavailable'))).toBeTruthy();
        expect(screen.queryByText(t('chat.policyViewReceipt'))).toBeNull();
    });
});

describe('a reply the phone lost its connection to', () => {
    const error = new GaiaUnreachableError(new Error('unreachable'));
    const body = 'Your phone lost the connection to your PC. GAIA may still be working on this answer there.';

    it('says the PC is out of reach, without pointing to logs', async () => {
        const lost = buildTail([], { status: 'idle', liveText: '', events: [], error, failed: false, stopState: undefined, stopError: undefined, failure: undefined, policyAlert: undefined })!;
        const queryClient = new QueryClient({ defaultOptions: { queries: { retry: false, gcTime: Infinity } } });
        await render(
            <SafeAreaProvider initialMetrics={{ frame: { x: 0, y: 0, width: 390, height: 800 }, insets: { top: 0, left: 0, right: 0, bottom: 0 } }}>
                <QueryClientProvider client={queryClient}>
                    <GaiaClientProvider client={createFakeClient()}>
                        <ThemeProvider>
                            <Tail tail={lost} line={null} onTryAgain={() => {}} onContinue={() => {}} />
                            <TailIssues tail={lost} local />
                            <Notice tone="warning" message="amber" testID="amber" />
                        </ThemeProvider>
                    </GaiaClientProvider>
                </QueryClientProvider>
            </SafeAreaProvider>,
        );
        expect(screen.getByText(t('mobileApp.error.networkTitle'))).toBeTruthy();
        expect(screen.getByText(body)).toBeTruthy();
        expect(screen.queryByText(t('msg.error'))).toBeNull();
        expect(screen.queryByTestId('see-logs')).toBeNull();
        expect(screen.getByTestId('try-again')).toBeTruthy();
        const box = (id: string) => StyleSheet.flatten(screen.getByTestId(id).props.style).backgroundColor;
        expect(box('reply-error')).toBe(box('amber'));
    });

    it('is read aloud in voice mode in the same words', () => {
        expect(failureLine(t, chatErrorInfo(error, t).text)).toBe(body);
    });
});
