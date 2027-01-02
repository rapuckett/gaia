// Copyright(C) 2026 Advanced Micro Devices, Inc. All rights reserved.
// SPDX-License-Identifier: MIT

import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { fireEvent, render, screen } from '@testing-library/react-native';
import type { ReactNode } from 'react';
import { Platform } from 'react-native';
import { SafeAreaProvider } from 'react-native-safe-area-context';

import type { OutputItem } from '@/api/client.types';
import { createFakeClient } from '@/api/fake';
import { GaiaClientProvider } from '@/data';
import { openPcFile } from '@/features/files/openPcFile';
import { ThemeProvider } from '@/ui';

import { jumpToMessage } from '../messages/jumpToMessage';
import { OutputsSection } from './OutputsSection';
import { useSessionPanelStore } from './panelStore';

jest.mock('expo-constants', () => ({ __esModule: true, default: { expoConfig: { version: 'test' } } }));
jest.mock('@/features/files/openPcFile', () => ({ openPcFile: jest.fn() }));
jest.mock('../messages/jumpToMessage', () => ({ jumpToMessage: jest.fn(() => true) }));

const describeNative = Platform.OS === 'web' ? describe.skip : describe;

const ITEM: OutputItem = {
    id: 'o1',
    kind: 'file',
    name: 'summary.md',
    path: '/Users/me/summary.md',
    detail: null,
    message_id: 7,
    created_at: null,
    change: null,
    state: 'present',
    openable: true,
    revealable: true,
};

function wrapper(client: ReturnType<typeof createFakeClient>) {
    const queryClient = new QueryClient({ defaultOptions: { queries: { retry: false } } });
    return function Wrapper({ children }: { children: ReactNode }) {
        return (
            <QueryClientProvider client={queryClient}>
                <GaiaClientProvider client={client}>
                    <SafeAreaProvider initialMetrics={{ frame: { x: 0, y: 0, width: 390, height: 800 }, insets: { top: 0, left: 0, right: 0, bottom: 0 } }}>
                        <ThemeProvider>{children}</ThemeProvider>
                    </SafeAreaProvider>
                </GaiaClientProvider>
            </QueryClientProvider>
        );
    };
}

describeNative('Outputs: row actions', () => {
    it('Go to turn and Preview are buttons that fire their handlers', async () => {
        useSessionPanelStore.getState().setSection('outputs', true);
        const client = createFakeClient({ outputs: { s1: { session_id: 's1', items: [ITEM] } } });
        const close = jest.fn();
        await render(<OutputsSection sessionId="s1" live={false} close={close} />, { wrapper: wrapper(client) });

        const goTo = await screen.findByTestId('output-go-to-turn-o1');
        expect(goTo.props.accessibilityRole).toBe('button');
        await fireEvent.press(goTo);
        expect(jumpToMessage).toHaveBeenCalledWith(7);
        expect(close).toHaveBeenCalled();

        const preview = screen.getByTestId('output-preview-o1');
        expect(preview.props.accessibilityRole).toBe('button');
        await fireEvent.press(preview);
        expect(openPcFile).toHaveBeenCalledWith('/Users/me/summary.md', 's1');
    });
});

describeNative('Outputs: a file only seen during commands', () => {
    const NOTE = 'Another app may have saved this file. Undo leaves it in place.';

    async function renderItems(items: OutputItem[]) {
        useSessionPanelStore.getState().setSection('outputs', true);
        const client = createFakeClient({ outputs: { s1: { session_id: 's1', items } } });
        await render(<OutputsSection sessionId="s1" live={false} close={jest.fn()} />, { wrapper: wrapper(client) });
        await screen.findByTestId(`output-go-to-turn-${items[0]!.id}`);
    }

    it('says Undo leaves it in place, and does not call it made by the chat', async () => {
        await renderItems([ITEM, { ...ITEM, id: 'o2', name: 'photo.jpg', path: '/Users/me/photo.jpg', observed_only: true }]);
        expect(screen.getAllByText(NOTE)).toHaveLength(1);
        expect(screen.getByLabelText('Chat outputs and files seen during commands')).toBeTruthy();
        expect(screen.getByTestId('output-go-to-turn-o2').props.accessibilityLabel).toBe('Go to the turn when photo.jpg changed');
        expect(screen.getByTestId('output-go-to-turn-o1').props.accessibilityLabel).toBe('Go to the turn that made summary.md');
    });

    it('keeps the ordinary list name and no note when every file is the chat\'s', async () => {
        await renderItems([ITEM]);
        expect(screen.queryByText(NOTE)).toBeNull();
        expect(screen.getByLabelText('What this chat produced')).toBeTruthy();
    });
});
