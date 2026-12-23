// Copyright(C) 2026 Advanced Micro Devices, Inc. All rights reserved.
// SPDX-License-Identifier: MIT

/* global jest */

import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { act, fireEvent, render, screen } from '@testing-library/react-native';
import type { ReactNode } from 'react';
import { SafeAreaProvider } from 'react-native-safe-area-context';

import type { Message, Session, StreamEvent, SystemStatus } from '@/api/client.types';
import { GaiaNetworkError } from '@/api/errors';
import { createFakeClient, type FakeGaiaClient } from '@/api/fake';
import { dropAllTurns, GaiaClientProvider } from '@/data';
import { useDropPcDataOnChange } from '@/features/pairing/pairedPcs';
import { useComposerQueueStore } from '@/features/composer/composerQueue';
import { useKeepUnsent } from '@/features/composer/keepUnsent';
import { useUndecidedStore } from '@/state/undecidedSends';
import { ThemeProvider } from '@/ui';
import { SheetHost } from '@/ui/overlays/SheetHost';

export const CHAT = 'chat-1';
export const TEXT = 'And the second file?';

const message = (id: number, role: Message['role'], content: string): Message => ({ id, session_id: CHAT, role, content, created_at: '2026-11-14T00:00:00Z', rag_sources: null });

export interface FakePc {
    client: FakeGaiaClient;
    /** What the PC has saved in the chat. */
    saved: Message[];
    up: boolean;
    /** How the next sends end before any event; null answers them. */
    refuseWith: Error | null;
    /** Save the message although the phone never hears back. */
    takesSilently: boolean;
}

/** A PC with one answered exchange that can go away: every read, send and attach then fails as an unreachable PC does. */
export function fakePc(): FakePc {
    const session: Session = { id: CHAT, title: 'A chat', created_at: '2026-11-14T00:00:00Z', updated_at: '2026-11-14T00:00:00Z', model: '', system_prompt: null, message_count: 2, document_ids: [] };
    const saved = [message(1, 'user', 'What is in the first file?'), message(2, 'assistant', 'The costs.')];
    const gone = () => new GaiaNetworkError('https://pc.local', new Error('connection refused'));
    const pc = { saved, up: true, refuseWith: null, takesSilently: false } as unknown as FakePc;
    const client = createFakeClient({
        sessions: [session],
        messages: { [CHAT]: saved },
        status: { lemonade_running: true, model_loaded: 'Qwen4-35B-A3B-GGUF', initialized: true, init_state: 'ready' } as SystemStatus,
        replies: async function* (text: string): AsyncGenerator<StreamEvent> {
            if (pc.takesSilently) saved.push(message(saved.length + 1, 'user', text), message(saved.length + 2, 'assistant', 'The hours.'));
            if (!pc.up) throw gone();
            if (pc.refuseWith) throw pc.refuseWith;
            saved.push(message(saved.length + 1, 'user', text), message(saved.length + 2, 'assistant', 'The hours.'));
            yield { type: 'chunk', content: 'The hours.' };
            yield { type: 'done', message_id: saved.length, content: 'The hours.' };
        },
    });
    const whileUp = <A extends unknown[], R>(call: (...args: A) => Promise<R>) => async (...args: A): Promise<R> => {
        if (!pc.up) throw gone();
        return call(...args);
    };
    client.getSession = whileUp(client.getSession.bind(client));
    client.getSystemStatus = whileUp(client.getSystemStatus.bind(client));
    // A copy, as over HTTP.
    client.getMessages = whileUp(async () => ({ messages: [...saved], total: saved.length }));
    const attach = client.attachToRun.bind(client);
    client.attachToRun = async function* (...args) {
        if (!pc.up) throw gone();
        yield* attach(...args);
    };
    pc.client = client;
    return pc;
}

/** As the app's root does. */
function PcData({ children }: { children: ReactNode }) {
    useDropPcDataOnChange();
    useKeepUnsent();
    return children;
}

export async function mountChat(client: FakeGaiaClient, children: ReactNode) {
    const queryClient = new QueryClient({ defaultOptions: { queries: { retry: false } } });
    const view = await render(
        <QueryClientProvider client={queryClient}>
            <GaiaClientProvider client={client}>
                <SafeAreaProvider initialMetrics={{ frame: { x: 0, y: 0, width: 390, height: 800 }, insets: { top: 0, left: 0, right: 0, bottom: 0 } }}>
                    <ThemeProvider>
                        <PcData>
                            <SheetHost>{children}</SheetHost>
                        </PcData>
                    </ThemeProvider>
                </SafeAreaProvider>
            </GaiaClientProvider>
        </QueryClientProvider>,
    );
    await advance(0);
    return { view, queryClient };
}

const STEP_MS = 1000;

/** In steps, as React only draws, and runs effects, between them. */
export async function advance(ms: number) {
    for (let left = ms; left >= 0; left -= STEP_MS) await act(async () => void (await jest.advanceTimersByTimeAsync(Math.min(left, STEP_MS))));
}

export async function type(text: string) {
    await fireEvent.changeText(screen.getByTestId('composer-input'), text);
    await fireEvent.press(screen.getByTestId('composer-send'));
    await advance(10);
}

/** What quitting the app loses: everything in memory. What it wrote to the phone stays. */
export async function quit() {
    await advance(10);
    await screen.unmount();
    dropAllTurns();
    useComposerQueueStore.setState({ byChat: {}, drafts: {}, returning: [], busy: [] });
    useUndecidedStore.setState({ byChat: {}, gone: [] });
}
