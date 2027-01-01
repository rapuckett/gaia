// Copyright(C) 2026 Advanced Micro Devices, Inc. All rights reserved.
// SPDX-License-Identifier: MIT

/** A request that waits while the chat's connection to the PC is lost and picked up again. */

import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { act, fireEvent, render, screen } from '@testing-library/react-native';
import { useLayoutEffect } from 'react';
import { AppState, Platform } from 'react-native';
import { SafeAreaProvider } from 'react-native-safe-area-context';

import { APPROVAL_ARM_MS } from '@webui/utils/permissionPrompts.core';
import { spokenApproval } from '@webui/voice/conversationRules.core';

import type { GaiaClient, StreamEvent } from '@/api/client.types';
import { GaiaStreamDroppedError } from '@/api/errors';
import { createFakeClient } from '@/api/fake';
import { GaiaClientProvider, useChatStream } from '@/data';
import { REPLAY_ASKS_MS, REPLAY_LIMIT_MS } from '@/data/chatStream';
import { isUnconfirmed, readTurn, useChatStreamStore } from '@/state/chatStreams';
import { ThemeProvider } from '@/ui';

import { PermissionPrompt } from './PermissionPrompt';
import { usePermissionPrompt, type PermissionPromptState } from './usePermissionPrompt';

const describeNative = Platform.OS === 'web' ? describe.skip : describe;
const CHAT = 's1';

const STEP: StreamEvent = { type: 'tool_start', tool: 'run_shell_command' };
const TEXT: StreamEvent = { type: 'chunk', content: 'Let me look.' };
const DONE: StreamEvent = { type: 'done', message_id: 2, content: 'Finished.' };
const ask = (id: string, command = 'mkdir berth') => ({ type: 'permission_request', tool: 'run_shell_command', confirm_id: id, timeout_seconds: 600, args: { command } }) as unknown as StreamEvent;

/** One connection to the turn: the test sends its events, and ends or drops it. */
function connection() {
    const waiting: (StreamEvent | 'end' | 'drop')[] = [];
    let wake = () => {};
    return {
        send(...events: (StreamEvent | 'end' | 'drop')[]) {
            waiting.push(...events);
            wake();
        },
        async *events(): AsyncGenerator<StreamEvent> {
            for (;;) {
                const next = waiting.shift();
                if (next === 'end') return;
                if (next === 'drop') throw new GaiaStreamDroppedError(new Error('reset'));
                if (next) yield next;
                else await new Promise<void>((resolve) => { wake = resolve; });
            }
        },
    };
}

let tellAppState: ((state: string) => void)[] = [];
let appState: PropertyDescriptor | undefined;
const setAppState = (state: string) => {
    Object.defineProperty(AppState, 'currentState', { configurable: true, get: () => state });
    tellAppState.forEach((tell) => tell(state));
};
const leaveAndReturn = async () => {
    await act(async () => setAppState('background'));
    await act(async () => setAppState('active'));
};
const pass = (ms: number) => act(async () => { await jest.advanceTimersByTimeAsync(ms); });
const armed = () => pass(APPROVAL_ARM_MS + 50);

let state: PermissionPromptState | null = null;
/** Whether the card was up at each change of the screen. */
let up: boolean[] = [];
function Chat() {
    useChatStream(CHAT);
    const now = usePermissionPrompt(CHAT);
    useLayoutEffect(() => {
        state = now;
        up.push(now !== null);
    });
    return now ? <PermissionPrompt key={now.prompt.id} {...now} allowableRef={allowable} {...room} /> : null;
}
/** What a spoken yes could allow now. */
const allowable: { current: (() => string | null) | null } = { current: null };
/** The height the card may take, where a test sets one. */
let room: { maxHeight?: number; keepClear?: number } = {};

/** Opens the chat with `c1` waiting. `next` is the connection each later try gets, in order. */
async function open() {
    const lines = [connection()];
    let tries = 0;
    const base = createFakeClient({ messages: { [CHAT]: [{ id: 1, session_id: CHAT, role: 'user', content: 'Go', created_at: '2026-11-12T00:00:00Z', rag_sources: null }] } });
    const client = {
        ...base,
        attachToRun: () => {
            const line = (lines[tries] ??= connection());
            tries += 1;
            return line.events();
        },
    } as GaiaClient & typeof base;
    const line = (n: number) => (lines[n] ??= connection());
    await render(
        <SafeAreaProvider initialMetrics={{ frame: { x: 0, y: 0, width: 390, height: 844 }, insets: { top: 0, left: 0, right: 0, bottom: 0 } }}>
            <QueryClientProvider client={new QueryClient({ defaultOptions: { queries: { retry: false, gcTime: Infinity } } })}>
                <GaiaClientProvider client={client}>
                    <ThemeProvider>
                        <Chat />
                    </ThemeProvider>
                </GaiaClientProvider>
            </QueryClientProvider>
        </SafeAreaProvider>,
    );
    await act(async () => line(0).send(TEXT, STEP, ask('c1')));
    await armed();
    expect(state?.prompt.id).toBe('c1');
    up = [];
    return { line, sent: () => client.confirmations.map(({ confirm_id, approved }) => [confirm_id, approved]) };
}
const allow = () => fireEvent.press(screen.getByTestId('perm-allow'));
const deny = () => fireEvent.press(screen.getByTestId('perm-deny'));
const settle = () => pass(20);

beforeEach(() => {
    jest.useFakeTimers();
    tellAppState = [];
    appState = Object.getOwnPropertyDescriptor(AppState, 'currentState');
    jest.spyOn(AppState, 'addEventListener').mockImplementation(((_: string, tell: (state: string) => void) => {
        tellAppState.push(tell);
        return { remove: () => { tellAppState = tellAppState.filter((it) => it !== tell); } };
    }) as unknown as typeof AppState.addEventListener);
});
afterEach(() => {
    state = null;
    room = {};
    (globalThis as { holdPreviewLayout?: boolean }).holdPreviewLayout = false;
    jest.restoreAllMocks();
    if (appState) Object.defineProperty(AppState, 'currentState', appState);
    else delete (AppState as unknown as Record<string, unknown>).currentState;
    useChatStreamStore.setState({ turns: {}, resolved: {} });
    jest.useRealTimers();
});

describeNative('a request waiting as the person comes back to the app', () => {
    it('stays on screen while the PC sends the turn again, one event at a time', async () => {
        const { line } = await open();
        await leaveAndReturn();
        for (const event of [TEXT, STEP, ask('c1')]) {
            await act(async () => line(1).send(event));
            await pass(100);
        }
        await pass(REPLAY_ASKS_MS);
        expect(state?.prompt.id).toBe('c1');
        expect(up).not.toContain(false);
    });

    it('takes no allow until the PC has asked again, then has its whole wait again', async () => {
        const { line, sent } = await open();
        await leaveAndReturn();
        await armed();
        await allow();
        await act(async () => line(1).send(TEXT, STEP));
        await pass(APPROVAL_ARM_MS - 50);
        await allow();
        expect(sent()).toEqual([]);
        await act(async () => line(1).send(ask('c1')));
        await pass(APPROVAL_ARM_MS - 50);
        await allow();
        expect(sent()).toEqual([]);
        await pass(100);
        await allow();
        await settle();
        expect(sent()).toEqual([['c1', true]]);
        expect(state).toBeNull();
    });

    it('takes no allow given another way meanwhile, and says so', async () => {
        const { sent } = await open();
        await leaveAndReturn();
        const told = jest.fn();
        await act(async () => state!.onAnswer('once', told));
        await act(async () => state!.onAnswer('always', told));
        await settle();
        expect(sent()).toEqual([]);
        expect(told.mock.calls).toEqual(Array(2).fill([{ line: 'mobileApp.voice.notYet', open: true }]));
    });

    it('starts the wait again though the PC asks in the same breath', async () => {
        const { line, sent } = await open();
        await act(async () => {
            setAppState('background');
            setAppState('active');
            line(1).send(TEXT, STEP, ask('c1'));
        });
        await allow();
        await pass(APPROVAL_ARM_MS - 50);
        await allow();
        expect(sent()).toEqual([]);
        await pass(100);
        await allow();
        await settle();
        expect(sent()).toEqual([['c1', true]]);
    });

    it.each([
        ['before the PC answers', []],
        ['while the turn is sent again', [TEXT, STEP]],
    ])('takes a deny %s', async (_, events) => {
        const { line, sent } = await open();
        await leaveAndReturn();
        await act(async () => line(1).send(...events));
        await armed();
        await deny();
        await settle();
        expect(sent()).toEqual([['c1', false]]);
        expect(state).toBeNull();
        // What the PC had sent before it heard brings nothing back.
        await act(async () => line(1).send(TEXT, ask('c1')));
        await pass(REPLAY_ASKS_MS);
        expect(state).toBeNull();
    });

    it.each<[string, (StreamEvent | 'end')[]]>([
        ['is not asked again', [TEXT, STEP]],
        ['is answered elsewhere', [TEXT, STEP, { type: 'permission_resolved', confirm_id: 'c1', approved: true } as unknown as StreamEvent]],
        ['went with its turn', [TEXT, STEP, DONE, 'end']],
        ['went with its turn, which is gone', ['end']],
    ])('goes away, and no tap meanwhile is a yes, when it %s', async (_, events) => {
        const { line, sent } = await open();
        await leaveAndReturn();
        await allow();
        await act(async () => line(1).send(...events));
        if (state) await allow();
        await pass(REPLAY_ASKS_MS + 50);
        expect(state).toBeNull();
        expect(screen.queryByTestId('perm-allow')).toBeNull();
        await armed();
        expect(sent()).toEqual([]);
        expect(readTurn(CHAT).pendingPermission).toBeNull();
    });

    it('goes away though the turn goes on sending', async () => {
        const { line } = await open();
        await leaveAndReturn();
        for (let ms = 0; ms <= REPLAY_LIMIT_MS; ms += 100) {
            await act(async () => line(1).send(TEXT));
            await pass(100);
        }
        expect(state).toBeNull();
    });

    it('stays while the turn comes in slowly, in several parts', async () => {
        const { line, sent } = await open();
        await leaveAndReturn();
        for (const part of [[TEXT], [STEP, TEXT], [TEXT], [STEP, TEXT], [STEP]]) {
            await act(async () => line(1).send(...part));
            await pass(REPLAY_ASKS_MS - 100);
        }
        await allow();
        await act(async () => line(1).send(ask('c1')));
        await pass(APPROVAL_ARM_MS - 50);
        await allow();
        expect(sent()).toEqual([]);
        await pass(REPLAY_LIMIT_MS);
        expect(state?.prompt.id).toBe('c1');
        expect(up).not.toContain(false);
    });

    it.each<[string, StreamEvent]>([
        ['how fast the model writes', { type: 'speed', tokens: 10, ms: 500 } as unknown as StreamEvent],
        ['what a command prints', { type: 'status', phase: 'command_output', lines: ['a berth'] } as unknown as StreamEvent],
    ])('goes away at once when the PC tells %s, which it never sends again', async (_, live) => {
        const { line } = await open();
        await leaveAndReturn();
        await act(async () => line(1).send(TEXT, STEP));
        expect(state?.prompt.id).toBe('c1');
        await act(async () => line(1).send(live));
        expect(state).toBeNull();
    });

    it('sends no yes for a request another has replaced, or that is gone', async () => {
        const { line, sent } = await open();
        const first = state!;
        const told = jest.fn();
        await leaveAndReturn();
        await act(async () => line(1).send(TEXT, STEP, ask('c2', 'rm -r berth')));
        await armed();
        await act(async () => first.onAnswer('once', told));
        await act(async () => line(1).send({ type: 'permission_resolved', confirm_id: 'c2', approved: false } as unknown as StreamEvent));
        await act(async () => first.onAnswer('once', told));
        await settle();
        expect(sent()).toEqual([]);
        expect(told.mock.calls).toEqual([[{ line: 'mobileApp.voice.notYet', open: true }], [{ line: 'notifications.answerExpired', open: false }]]);
    });

    it('keeps one the PC asked again, however long it goes on waiting, though the event is the very same object', async () => {
        const { line, sent } = await open();
        const again = ask('c1');
        await act(async () => line(0).send(again));
        await leaveAndReturn();
        await act(async () => line(1).send(TEXT, STEP, again));
        await allow();
        expect(sent()).toEqual([]);
        await pass(3 * REPLAY_ASKS_MS);
        expect(state?.prompt.id).toBe('c1');
        expect(up).not.toContain(false);
        await allow();
        await settle();
        expect(sent()).toEqual([['c1', true]]);
    });

    it('stays through leaving twice, whatever the first return had heard', async () => {
        const { line, sent } = await open();
        await leaveAndReturn();
        await act(async () => line(1).send(TEXT));
        await pass(REPLAY_ASKS_MS / 2);
        await act(async () => setAppState('background'));
        // The phone may stop the app here, with the first return's wait for the PC running out.
        await pass(REPLAY_ASKS_MS);
        expect(state?.prompt.id).toBe('c1');
        await act(async () => setAppState('active'));
        // The first return's connection says nothing any more.
        await act(async () => line(1).send(ask('c1')));
        await armed();
        await allow();
        expect(sent()).toEqual([]);
        await act(async () => line(2).send(TEXT, STEP, ask('c1')));
        await pass(APPROVAL_ARM_MS - 50);
        await allow();
        expect(sent()).toEqual([]);
        await pass(REPLAY_ASKS_MS);
        expect(up).not.toContain(false);
        await allow();
        await settle();
        expect(sent()).toEqual([['c1', true]]);
    });

    it('stays though more arrives as the app is in the background', async () => {
        const { line } = await open();
        await leaveAndReturn();
        await act(async () => line(1).send(TEXT));
        await act(async () => setAppState('background'));
        await act(async () => line(1).send(STEP));
        await pass(2 * REPLAY_ASKS_MS);
        expect(state?.prompt.id).toBe('c1');
        await act(async () => setAppState('active'));
        await act(async () => line(2).send(TEXT, STEP, ask('c1')));
        await pass(2 * REPLAY_ASKS_MS);
        expect(state?.prompt.id).toBe('c1');
        expect(up).not.toContain(false);
    });

    it('is another thing to say yes to once asked again, though nothing in it changed', async () => {
        const { line } = await open();
        const before = allowable.current!();
        expect(before).toMatch(/^c1\u0000/);
        await armed();
        expect(allowable.current!()).toBe(before);
        await leaveAndReturn();
        await armed();
        expect(allowable.current!()).toBeNull();
        await act(async () => line(1).send(TEXT, STEP, ask('c1')));
        expect(allowable.current!()).toBeNull();
        await pass(2 * APPROVAL_ARM_MS);
        const after = allowable.current!();
        expect(after).toMatch(/^c1\u0000/);
        expect(after).not.toBe(before);
    });

    it("takes no screen reader's allow until the PC has asked again", async () => {
        const { line, sent } = await open();
        const activate = () => {
            const { onAccessibilityTap, onAccessibilityAction } = screen.getByTestId('perm-allow').props;
            return act(async () => (Platform.OS === 'ios' ? onAccessibilityTap() : onAccessibilityAction({ nativeEvent: { actionName: 'activate' } })));
        };
        await leaveAndReturn();
        await armed();
        await activate();
        await act(async () => line(1).send(TEXT, STEP));
        await pass(APPROVAL_ARM_MS - 50);
        await activate();
        await act(async () => line(1).send(ask('c1')));
        await activate();
        await settle();
        expect(sent()).toEqual([]);
        await armed();
        await activate();
        await settle();
        expect(sent()).toEqual([['c1', true]]);
    });

    it('shows what the PC now asks under the same id, and waits for it to be read', async () => {
        const { line, sent } = await open();
        await leaveAndReturn();
        await act(async () => line(1).send(TEXT, STEP, ask('c1', 'rm -r berth')));
        expect(state?.prompt.toolArgs).toEqual({ command: 'rm -r berth' });
        expect(screen.getByTestId('perm-preview-content')).toHaveTextContent(/rm -r berth/);
        await pass(APPROVAL_ARM_MS - 50);
        await allow();
        expect(sent()).toEqual([]);
        await pass(3 * APPROVAL_ARM_MS);
        await allow();
        await settle();
        expect(sent()).toEqual([['c1', true]]);
    });

    it('has a command that starts below its box scrolled to and read again', async () => {
        (globalThis as { holdPreviewLayout?: boolean }).holdPreviewLayout = true;
        room = { maxHeight: 560, keepClear: 56 };
        const { line, sent } = await open();
        const at = (id: string, y: number, height: number) => fireEvent(screen.getByTestId(id), 'layout', { nativeEvent: { layout: { x: 0, y, width: 342, height } } });
        await at('perm-lead-part', 300, 300);
        await at('perm-preview-content', 0, 620);
        await at('perm-preview-scroll', 0, 80);
        await fireEvent(screen.getByTestId('perm-preview-scroll'), 'contentSizeChange', 342, 620);
        const drag = async (y: number) => {
            for (const event of ['scrollBeginDrag', 'scroll', 'scrollEndDrag', 'momentumScrollEnd']) await fireEvent(screen.getByTestId('perm-preview-scroll'), event, { nativeEvent: { contentOffset: { x: 0, y } } });
            await pass(4 * APPROVAL_ARM_MS);
        };
        await pass(4 * APPROVAL_ARM_MS);
        expect(allowable.current!()).toBeNull();
        await drag(300);
        await drag(0);
        expect(allowable.current!()).not.toBeNull();
        await leaveAndReturn();
        await act(async () => line(1).send(TEXT, STEP, ask('c1')));
        await pass(4 * APPROVAL_ARM_MS);
        expect(allowable.current!()).toBeNull();
        await allow();
        await settle();
        expect(sent()).toEqual([]);
        await drag(300);
        await allow();
        await settle();
        expect(sent()).toEqual([['c1', true]]);
    });

    it('gives way to another request, which has its own wait', async () => {
        const { line, sent } = await open();
        await leaveAndReturn();
        await act(async () => line(1).send(TEXT, STEP, ask('c2', 'rm -r berth')));
        expect(state?.prompt.id).toBe('c2');
        await pass(APPROVAL_ARM_MS - 50);
        await allow();
        expect(sent()).toEqual([]);
        await pass(100);
        await allow();
        await settle();
        expect(sent()).toEqual([['c2', true]]);
    });

    it('takes no yes begun on a card that went and was asked again under the same id', async () => {
        const { line } = await open();
        const begunOn = allowable.current?.() ?? null;
        expect(begunOn).not.toBeNull();
        await act(async () => line(0).send({ type: 'permission_resolved', confirm_id: 'c1' } as unknown as StreamEvent));
        await settle();
        expect(state).toBeNull();
        await act(async () => line(0).send(ask('c1')));
        await armed();
        const now = allowable.current?.() ?? null;
        expect(now).not.toBeNull();
        expect(spokenApproval({ text: 'yes', afterSpeech: true, begunOn: now, now, askedId: 'c1' })).toBe('allow');
        expect(spokenApproval({ text: 'yes', afterSpeech: true, begunOn, now, askedId: 'c1' })).toBe('refused');
    });
});

/** Two chats followed at once, `s1` and `s2`, each with its own connections: what each turn waits for as the person comes back. */
async function openTwo(first: StreamEvent, second: StreamEvent) {
    const lines: Record<string, ReturnType<typeof connection>[]> = { s1: [], s2: [] };
    const base = createFakeClient();
    const client = {
        ...base,
        attachToRun: (id: string) => {
            const line = connection();
            lines[id].push(line);
            return line.events();
        },
    } as GaiaClient & typeof base;
    const Both = () => {
        useChatStream('s1');
        useChatStream('s2');
        return null;
    };
    await render(
        <QueryClientProvider client={new QueryClient({ defaultOptions: { queries: { retry: false, gcTime: Infinity } } })}>
            <GaiaClientProvider client={client}>
                <Both />
            </GaiaClientProvider>
        </QueryClientProvider>,
    );
    await act(async () => {
        lines.s1[0].send(TEXT, STEP, first);
        lines.s2[0].send(TEXT, STEP, second);
    });
    await leaveAndReturn();
    return { s1: lines.s1[1], s2: lines.s2[1] };
}

describeNative('two chats waiting as the person comes back', () => {
    it('are each kept or dropped by what the PC says of that chat alone', async () => {
        const { s1, s2 } = await openTwo(ask('c1'), ask('c2'));
        expect(['s1', 's2'].map((id) => isUnconfirmed(readTurn(id)))).toEqual([true, true]);
        await act(async () => {
            s1.send(TEXT, STEP, ask('c1'));
            s2.send(TEXT);
        });
        expect(['s1', 's2'].map((id) => isUnconfirmed(readTurn(id)))).toEqual([false, true]);
        await pass(REPLAY_ASKS_MS + 50);
        expect(readTurn('s1').pendingPermission?.confirm_id).toBe('c1');
        expect(readTurn('s2').pendingPermission).toBeNull();
    });
});

describeNative('a question waiting as the person comes back', () => {
    const question = (id: string) => ({ type: 'needs_input', request_id: id, question: 'Which berth?' }) as unknown as StreamEvent;

    it('stays while the PC sends the turn again, and goes when it is not asked again or the turn went on', async () => {
        const { s1, s2 } = await openTwo(question('q1'), question('q2'));
        const seen: (string | undefined)[] = [];
        const stop = useChatStreamStore.subscribe((now) => seen.push(now.turns.s1?.pendingQuestion?.request_id));
        await act(async () => {
            s1.send(TEXT, STEP, question('q1'));
            s2.send(TEXT, STEP);
        });
        expect(readTurn('s2').pendingQuestion?.request_id).toBe('q2');
        await pass(REPLAY_ASKS_MS + 50);
        stop();
        expect(new Set(seen)).toEqual(new Set(['q1']));
        expect(readTurn('s2').pendingQuestion).toBeNull();
        await act(async () => s1.send(STEP));
        expect(readTurn('s1').pendingQuestion).toBeNull();
    });
});

describeNative('a request waiting as the connection drops with the app open', () => {
    it('stays on screen and takes no allow until the PC has asked again', async () => {
        const { line, sent } = await open();
        await act(async () => line(0).send('drop'));
        await armed();
        await allow();
        expect(sent()).toEqual([]);
        // Past the wait before the first try.
        await pass(5000);
        await act(async () => line(1).send(TEXT, STEP, ask('c1')));
        await pass(APPROVAL_ARM_MS - 50);
        await allow();
        expect(sent()).toEqual([]);
        await pass(100);
        expect(up).toContain(true);
        expect(up).not.toContain(false);
        await allow();
        await settle();
        expect(sent()).toEqual([['c1', true]]);
        expect(state).toBeNull();
    });
});
