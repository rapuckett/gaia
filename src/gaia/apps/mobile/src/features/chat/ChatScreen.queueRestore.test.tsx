// Copyright(C) 2026 Advanced Micro Devices, Inc. All rights reserved.
// SPDX-License-Identifier: MIT

import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { act, fireEvent, render, screen, waitFor } from '@testing-library/react-native';
import type { ReactNode } from 'react';
import { SafeAreaProvider } from 'react-native-safe-area-context';

import type { FollowUpOutcome, Message, StreamEvent, SystemStatus } from '@/api/client.types';
import { GaiaApiError } from '@/api/errors';
import { createFakeClient } from '@/api/fake';
import { GaiaClientProvider } from '@/data';
import { queryKeys } from '@/data/queries';
import { RESTORE_SETTLE_MS, useComposerQueueStore } from '@/features/composer/composerQueue';
import { translator } from '@/i18n/useT';
import { useChatStreamStore } from '@/state/chatStreams';
import { useResearchStore } from '@/state/research';
import { ThemeProvider } from '@/ui';
import { SheetHost } from '@/ui/overlays/SheetHost';

import { ChatScreen } from './ChatScreen';

jest.mock('expo-clipboard', () => ({ setStringAsync: jest.fn(() => Promise.resolve(true)) }));
jest.mock('./header', () => ({ ChatHeader: () => null }));

const t = translator('en');
const CHAT = 'chat-1';
const TICK_MS = RESTORE_SETTLE_MS / 3;

const SESSION = {
    id: CHAT,
    title: 'A chat',
    created_at: '2026-11-14T00:00:00Z',
    updated_at: '2026-11-14T00:00:00Z',
    model: '',
    system_prompt: null,
    message_count: 1,
    document_ids: [],
};

const HEALTHY = { lemonade_running: true, context_size_sufficient: true, model_context_size: 65536, model_loaded: 'Gemma-4-E4B-it-GGUF', init_state: 'ready', download_progress: null } as unknown as SystemStatus;

const message = (id: number, role: 'user' | 'assistant', content: string): Message => ({ id, session_id: CHAT, role, content, created_at: '2026-11-14T00:00:00Z', rag_sources: null });

const advance = (ms: number) => act(async () => void (await jest.advanceTimersByTimeAsync(ms)));

/** A reply that is running, with A offered to it and B behind A; Stop pressed, reply ended, PC unreachable. */
async function stoppedWithPcAway() {
    let finish!: () => void;
    const finished = new Promise<void>((resolve) => (finish = resolve));
    let pcUp = false;
    let outcome: FollowUpOutcome = { taken: [], returned: [] };
    const client = createFakeClient({
        sessions: [SESSION],
        messages: { [CHAT]: [message(1, 'user', 'first')] },
        replies: async function* (): AsyncGenerator<StreamEvent> {
            yield { type: 'chunk', content: 'Working' };
            await finished;
            yield { type: 'done', cancelled: true, message_id: 2, content: 'Working' };
        },
    });
    client.getFollowUpOutcome = async () => {
        if (!pcUp) throw new GaiaApiError(409, 'The reply has not ended yet.');
        return outcome;
    };
    client.getSystemStatus = async () => {
        if (!pcUp) throw new GaiaApiError(503, 'The PC is not answering.');
        return { ...HEALTHY };
    };
    const queryClient = new QueryClient({ defaultOptions: { queries: { retry: false, gcTime: Infinity } } });
    const wrapper = ({ children }: { children: ReactNode }) => (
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
    await render(<ChatScreen sessionId={CHAT} />, { wrapper });

    const type = async (text: string) => {
        await fireEvent.changeText(await screen.findByTestId('composer-input'), text);
        await fireEvent.press(screen.getByTestId('composer-send'));
    };
    await type('first');
    await screen.findByText(/Working/);
    await type('A message');
    const offered = useComposerQueueStore.getState().byChat[CHAT]![0]!;
    await fireEvent.press(await screen.findByTestId(`queued-steer-${offered.id}`));
    await waitFor(() => expect(useComposerQueueStore.getState().byChat[CHAT]![0]!.state).toBe('delivered'));
    await type('B message');
    await fireEvent.press(screen.getByTestId('composer-stop'));
    await act(async () => finish());
    await advance(0);
    return {
        client,
        offered,
        pcAnswers: async (taken: FollowUpOutcome) => {
            pcUp = true;
            outcome = taken;
            await act(async () => void (await queryClient.invalidateQueries({ queryKey: queryKeys.systemStatus })));
        },
        teardown: () => queryClient.clear(),
    };
}

describe('ChatScreen: a stopped queue waits for the PC', () => {
    beforeEach(() => {
        jest.useFakeTimers();
        useChatStreamStore.setState({ turns: {}, resolved: {} });
        useComposerQueueStore.setState({ byChat: {}, drafts: {}, returning: [] });
        useResearchStore.setState({ research: {} });
    });
    afterEach(() => jest.useRealTimers());

    it('keeps both messages out of the box while the PC is away, then returns them joined once its status answers', async () => {
        const { client, pcAnswers, teardown } = await stoppedWithPcAway();

        await advance(TICK_MS);
        expect(screen.getByTestId('composer-input').props.value).toBe('');
        expect(screen.getByText('A message')).toBeTruthy();
        expect(screen.queryByText(t('queue.notSentBare'))).toBeNull();
        expect(client.sent.map((s) => s.message)).toEqual(['first']);

        await pcAnswers({ taken: [], returned: ['A message'] });
        await waitFor(() => expect(screen.getByTestId('composer-input').props.value).toBe('A message\n\nB message'));
        expect(client.sent.map((s) => s.message)).toEqual(['first']);
        expect(screen.queryByTestId('queued-messages')).toBeNull();
        teardown();
    }, 20_000);

    it('shows the offered message as Not sent and returns the rest once 15 s pass without an answer', async () => {
        const { client, offered, teardown } = await stoppedWithPcAway();

        await advance(RESTORE_SETTLE_MS - TICK_MS);
        expect(screen.getByTestId('composer-input').props.value).toBe('');

        await advance(2 * TICK_MS);
        await waitFor(() => expect(screen.getByTestId('composer-input').props.value).toBe('B message'));
        expect(screen.getByTestId(`queued-${offered.id}`)).toBeTruthy();
        expect(screen.getByText('A message')).toBeTruthy();
        expect(screen.getByText(t('queue.notSentBare'))).toBeTruthy();
        expect(client.sent.map((s) => s.message)).toEqual(['first']);
        teardown();
    }, 20_000);
});
