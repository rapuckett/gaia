// Copyright(C) 2026 Advanced Micro Devices, Inc. All rights reserved.
// SPDX-License-Identifier: MIT

/* global jest */

import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { act, fireEvent, render, screen } from '@testing-library/react-native';
import type { ReactNode } from 'react';
import { SafeAreaProvider } from 'react-native-safe-area-context';

import { keptAfterFailedResend } from '@webui/utils/chatStream';

import type { Message, Session, StreamEvent, SystemStatus } from '@/api/client.types';
import { GaiaApiError, GaiaNetworkError } from '@/api/errors';
import { createFakeClient, type FakeGaiaClient } from '@/api/fake';
import { dropAllTurns, GaiaClientProvider } from '@/data';
import { useDropPcDataOnChange } from '@/features/pairing/pairedPcs';
import { useComposerQueueStore } from '@/features/composer/composerQueue';
import { useKeepUnsent } from '@/features/composer/keepUnsent';
import { dropAllAttached } from '@/state/attachments';
import { useConnectionStore } from '@/state/connection';
import { useUndecidedStore } from '@/state/undecidedSends';
import { ThemeProvider } from '@/ui';
import { SheetHost } from '@/ui/overlays/SheetHost';

export const CHAT = 'chat-1';
export const TEXT = 'And the second file?';
/** The exchange the chat starts with. */
export const QUESTION = 'What is in the first file?';
export const ANSWER = 'The costs.';

export const message = (id: number, role: Message['role'], content: string): Message => ({ id, session_id: CHAT, role, content, created_at: '2026-11-14T00:00:00Z', rag_sources: null });

export interface FakePc {
    client: FakeGaiaClient;
    /** What the PC has saved in the chat. */
    saved: Message[];
    up: boolean;
    /** How the next sends end before any event; null answers them. */
    refuseWith: Error | null;
    /** Save the message although the phone never hears back. */
    takesSilently: boolean;
    /** Take the next sends and save each as a try that got no answer. */
    fails: boolean;
    /** Go away as the next turn ends, before the phone can read the chat again. */
    leavesAfterTurn: boolean;
    /** What the PC says of itself. */
    status: SystemStatus;
}

const STATUS = { lemonade_running: true, model_loaded: 'Qwen4-35B-A3B-GGUF', initialized: true, init_state: 'ready' } as SystemStatus;
export const READY = STATUS;
export const STARTING = { ...STATUS, init_state: 'initializing', init_tasks: [{ name: 'Loading the model', status: 'running' }] } as SystemStatus;

/** A PC with one answered exchange that can go away: every read, send and attach then fails as an unreachable PC does. */
export function fakePc(): FakePc {
    const session: Session = { id: CHAT, title: 'A chat', created_at: '2026-11-14T00:00:00Z', updated_at: '2026-11-14T00:00:00Z', model: '', system_prompt: null, message_count: 2, document_ids: [] };
    const saved = [message(1, 'user', QUESTION), message(2, 'assistant', ANSWER)];
    const gone = () => new GaiaNetworkError('https://pc.local', new Error('connection refused'));
    const pc = { saved, up: true, refuseWith: null, takesSilently: false, fails: false, leavesAfterTurn: false, status: STATUS } as unknown as FakePc;
    const client = createFakeClient({
        sessions: [session],
        messages: { [CHAT]: saved },
    });
    let nextId = 3;
    // As the PC's `replace_from`: what is asked again is set aside, and comes back, less its own empty tries, unless the new turn is answered.
    client.sendMessage = async function* (chat, text, options): AsyncGenerator<StreamEvent> {
        const from = options?.replaceFrom;
        client.sent.push({ sessionId: chat, message: text, ...(from != null ? { replaceFrom: from } : {}) });
        if (!pc.up && !pc.takesSilently) throw gone();
        if (pc.refuseWith) throw pc.refuseWith;
        const at = saved.findIndex((m) => m.id === from && m.role === 'user');
        if (from != null && at < 0) throw new GaiaApiError(404, 'The question to ask again is no longer in this chat.');
        const aside = at < 0 ? [] : saved.splice(at);
        const back = pc.fails ? keptAfterFailedResend(aside, text) : [];
        const asked = { ...message(nextId++, 'user', text), created_at: new Date().toISOString(), ...(back.some((m) => m.id === from) ? { retryOf: from } : {}) };
        const reply = { ...message(nextId++, 'assistant', pc.fails ? 'The monthly limit was reached.' : 'The hours.'), ...(pc.fails ? { failed: true, noAnswer: true } : {}) };
        saved.push(...back, asked, reply);
        if (!pc.up) throw gone();
        if (!pc.fails) yield { type: 'chunk', content: reply.content };
        if (pc.leavesAfterTurn) pc.up = false;
        yield { type: 'done', message_id: reply.id, content: reply.content, ...(pc.fails ? { failed: true, no_answer: true } : {}) } as StreamEvent;
    };
    const whileUp = <A extends unknown[], R>(call: (...args: A) => Promise<R>) => async (...args: A): Promise<R> => {
        if (!pc.up) throw gone();
        return call(...args);
    };
    client.getSession = whileUp(client.getSession.bind(client));
    client.getSystemStatus = whileUp(async () => pc.status);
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

/** As the app's root does: the client changes in the same render as the PC in use. */
function PcClient({ client, others, children }: { client: FakeGaiaClient; others: Record<string, FakeGaiaClient>; children: ReactNode }) {
    const pcId = useConnectionStore((s) => s.connection?.pcId);
    return <GaiaClientProvider client={(pcId && others[pcId]) || client}>{children}</GaiaClientProvider>;
}

/** `others` are the clients of further PCs, by PC id; every other PC gets `client`. */
export async function mountChat(client: FakeGaiaClient, children: ReactNode, others: Record<string, FakeGaiaClient> = {}) {
    const queryClient = new QueryClient({ defaultOptions: { queries: { retry: false } } });
    const view = await render(
        <QueryClientProvider client={queryClient}>
            <PcClient client={client} others={others}>
                <SafeAreaProvider initialMetrics={{ frame: { x: 0, y: 0, width: 390, height: 800 }, insets: { top: 0, left: 0, right: 0, bottom: 0 } }}>
                    <ThemeProvider>
                        <PcData>
                            <SheetHost>{children}</SheetHost>
                        </PcData>
                    </ThemeProvider>
                </SafeAreaProvider>
            </PcClient>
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
    dropAllAttached();
    useComposerQueueStore.setState({ byChat: {}, drafts: {}, returning: [], busy: [] });
    useUndecidedStore.setState({ byChat: {}, gone: [] });
}
