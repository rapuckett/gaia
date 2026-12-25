// Copyright(C) 2026 Advanced Micro Devices, Inc. All rights reserved.
// SPDX-License-Identifier: MIT

import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { act, fireEvent, render, screen, waitFor } from '@testing-library/react-native';
import type { ReactNode } from 'react';
import { Platform } from 'react-native';
import { SafeAreaProvider } from 'react-native-safe-area-context';

import { GaiaApiError } from '@/api/errors';
import { createFakeClient } from '@/api/fake';
import { GaiaClientProvider } from '@/data';
import { ThemeProvider } from '@/ui';
import { SheetHost } from '@/ui/overlays/SheetHost';

import { ScheduleSection } from './chat/session-panel/FocusSections';
import { DocumentsScreen } from './documents/DocumentsScreen';
import { TurnTaking } from './settings/panes/voice/TurnTaking';
import { ModelRow } from './setup/steps/DownloadRows';

jest.mock('@/features/nav/ScreenHeader', () => ({ ScreenHeader: () => null }));
jest.mock('expo-router', () => ({ useRouter: () => ({ push: jest.fn() }) }));

const describeNative = Platform.OS === 'web' ? describe.skip : describe;

function shell(client: ReturnType<typeof createFakeClient>) {
    const queryClient = new QueryClient({ defaultOptions: { queries: { retry: false } } });
    return function Shell({ children }: { children: ReactNode }) {
        return (
        <QueryClientProvider client={queryClient}>
            <GaiaClientProvider client={client}>
                <SafeAreaProvider initialMetrics={{ frame: { x: 0, y: 0, width: 390, height: 800 }, insets: { top: 0, left: 0, right: 0, bottom: 0 } }}>
                    <ThemeProvider>
                        <SheetHost>{children}</SheetHost>
                    </ThemeProvider>
                </SafeAreaProvider>
            </GaiaClientProvider>
        </QueryClientProvider>
        );
    };
}

/** A request the test answers when it chooses. */
function held<T>() {
    let answer!: (value: T) => void;
    let refuse!: (error: Error) => void;
    const promise = new Promise<T>((yes, no) => {
        answer = yes;
        refuse = no;
    });
    return { promise, answer, refuse };
}

describeNative('taps that answer at once', () => {
    it('Use in chat shows it is busy, sends once, and comes back when refused', async () => {
        const client = createFakeClient({
            sessions: [{ id: 'chat-1', title: 'A chat', document_ids: [] } as never],
            documents: { documents: [{ id: 'a', filename: 'a.pdf', filepath: '/d/a.pdf', file_size: 10, chunk_count: 1, indexed_at: '2026-11-14T00:00:00Z', indexing_status: 'complete' }], total: 1, total_chunks: 1, total_size_bytes: 10 } as never,
        });
        const request = held<void>();
        const attach = jest.spyOn(client, 'attachDocument').mockReturnValue(request.promise);
        await render(<DocumentsScreen chatId="chat-1" />, { wrapper: shell(client) });
        await waitFor(() => expect(screen.getByTestId('doc-attach')).toBeTruthy());
        await fireEvent.press(screen.getByTestId('doc-attach'));
        expect(screen.getByTestId('doc-attach').props.accessibilityState.busy).toBe(true);
        await fireEvent.press(screen.getByTestId('doc-attach'));
        expect(attach).toHaveBeenCalledTimes(1);
        await act(async () => request.refuse(new GaiaApiError(500, 'No room.')));
        await waitFor(() => expect(screen.getByTestId('doc-attach').props.accessibilityState.busy).toBeFalsy());
    });

    it('Retry without the admin key says what to paste', async () => {
        const onRetry = jest.fn();
        const model = { id: 'm1', roles: ['embedding'], state: 'failed', error_kind: 'refused', error: null, bytes_done: 0, bytes_total: 0, log: [] } as never;
        await render(
            <ModelRow model={model} name="m" estimate={undefined} now={0} freeGb={null} checking={false} checkingFor={0} retryLater={false} idle={false} busy={false} askKey onRetry={onRetry} onResume={jest.fn()} onSkip={jest.fn()} onRestart={jest.fn()} />,
            { wrapper: shell(createFakeClient()) },
        );
        await fireEvent.press(screen.getByTestId('download-retry'));
        expect(await screen.findByText(/admin key\.$/)).toBeTruthy();
        expect(onRetry).not.toHaveBeenCalled();
    });

    it('Turn taking moves at once, and back when refused', async () => {
        const client = createFakeClient({ voiceSettings: { language: null, asr_model: 'auto', turn_taking: 'hands_free', silence_ms: 700, status_updates: true, captions: false, wake_word: true, volume: 80, chime: true } as never });
        const request = held<never>();
        jest.spyOn(client, 'updateVoiceSettings').mockReturnValue(request.promise);
        await render(<TurnTaking />, { wrapper: shell(client) });
        const push = () => screen.getByTestId('voice-turn-taking-push_to_talk');
        await waitFor(() => expect(push()).toBeTruthy());
        await fireEvent.press(push());
        await waitFor(() => expect(push().props.accessibilityState.checked).toBe(true));
        await act(async () => request.refuse(new GaiaApiError(500, 'No.')));
        await waitFor(() => expect(push().props.accessibilityState.checked).toBe(false));
    });

    it('Run now in the chat panel shows it is starting', async () => {
        const client = createFakeClient();
        jest.spyOn(client, 'runSchedule').mockReturnValue(new Promise(() => undefined));
        const schedule = { id: 's1', name: 'Daily', status: 'active', description: 'Every day', run_count: 0, next_run_at: null, running: false } as never;
        await render(<ScheduleSection schedules={[schedule]} />, { wrapper: shell(client) });
        await fireEvent.press(screen.getByLabelText('Run now'));
        await waitFor(() => expect(screen.getByLabelText('Run now').props.accessibilityState.busy).toBe(true));
    });
});
