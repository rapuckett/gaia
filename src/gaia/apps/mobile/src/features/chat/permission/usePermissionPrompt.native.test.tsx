// Copyright(C) 2026 Advanced Micro Devices, Inc. All rights reserved.
// SPDX-License-Identifier: MIT

import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { act, fireEvent, render, screen, waitFor } from '@testing-library/react-native';
import { useLayoutEffect } from 'react';
import { Platform } from 'react-native';
import { SafeAreaProvider } from 'react-native-safe-area-context';

import { APPROVAL_ARM_MS } from '@webui/utils/permissionPrompts.core';

import type { StreamEvent } from '@/api/client.types';
import { GaiaNetworkError, GaiaStreamDroppedError, GaiaUnreachableError } from '@/api/errors';
import { createFakeClient } from '@/api/fake';
import { createHttpClient } from '@/api/http';
import { attachTurn, detachTurn, GaiaClientProvider } from '@/data';
import { translator } from '@/i18n/useT';
import { useAlwaysEverywhere } from '@/state/alwaysEverywhere';
import { applyEvent, IDLE_TURN, markPromptResolved, readTurn, useChatStreamStore } from '@/state/chatStreams';
import { createRecordingFetch, jsonResponse } from '@/test-support/fakeFetch';
import { ThemeProvider } from '@/ui';

import { PermissionPrompt } from './PermissionPrompt';
import { usePermissionPrompt, type PermissionChoice, type PermissionPromptState } from './usePermissionPrompt';

const describeNative = Platform.OS === 'web' ? describe.skip : describe;
const t = translator('en');
const CHAT = 's1';
const ENDED = 'That permission prompt is no longer waiting for an answer.';

const EDIT = {
    type: 'permission_request', tool: 'edit_file', confirm_id: 'c1', timeout_seconds: 600,
    args: { file_path: '/Users/Shared/notes/plan.md', old_content: 'Draft', new_content: 'Final' },
    always_scope: 'edit_file on plan.md', changes_scope: 'changes to files in /Users/Shared/notes',
} as unknown as StreamEvent;

let state: PermissionPromptState | null = null;
function Card() {
    const now = usePermissionPrompt(CHAT);
    useLayoutEffect(() => {
        state = now;
    });
    return now ? <PermissionPrompt key={now.prompt.id} {...now} /> : null;
}

async function mount(answer: () => ReturnType<typeof jsonResponse> = () => jsonResponse({ status: 'ok', approved: true, granted: null }), asked: StreamEvent = EDIT) {
    let reply = answer;
    const { fetch, calls } = createRecordingFetch(({ url }) => (url.endsWith('/api/chat/confirm-tool') ? reply() : jsonResponse({})));
    useChatStreamStore.setState({ turns: { [CHAT]: applyEvent({ ...IDLE_TURN, status: 'streaming' }, asked) }, resolved: {} });
    await render(
        <SafeAreaProvider initialMetrics={{ frame: { x: 0, y: 0, width: 390, height: 844 }, insets: { top: 0, left: 0, right: 0, bottom: 0 } }}>
            <QueryClientProvider client={new QueryClient({ defaultOptions: { queries: { retry: false } } })}>
                <GaiaClientProvider client={createHttpClient({ baseUrl: 'http://192.168.1.20:4200', fetch })}>
                    <ThemeProvider>
                        <Card />
                    </ThemeProvider>
                </GaiaClientProvider>
            </QueryClientProvider>
        </SafeAreaProvider>,
    );
    const bodies = () => calls.filter((c) => c.url.endsWith('/api/chat/confirm-tool')).map((c) => JSON.parse(c.body as string) as unknown);
    return { bodies, answerWith: (next: typeof answer) => { reply = next; } };
}

const answer = async (choice: PermissionChoice) => {
    let settled = false;
    await act(async () => state!.onAnswer(choice, () => { settled = true; }));
    await waitFor(() => expect(settled && !state?.busy).toBe(true));
    // The query client tells its observers a tick later.
    await act(async () => { jest.advanceTimersByTime(20); });
};
const armed = () => act(async () => { jest.advanceTimersByTime(APPROVAL_ARM_MS + 50); });
const shown = () => JSON.stringify(screen.toJSON());
const pending = () => readTurn(CHAT).pendingPermission;

beforeEach(() => jest.useFakeTimers());
afterEach(() => {
    useAlwaysEverywhere.setState({ on: false });
    useChatStreamStore.setState({ turns: {}, resolved: {} });
    jest.useRealTimers();
});

describeNative('what an answer sends to the PC', () => {
    const base = { session_id: CHAT, confirm_id: 'c1' };
    it.each<[PermissionChoice, boolean, object]>([
        ['once', false, { ...base, approved: true, always: false }],
        ['once', true, { ...base, approved: true, always: false }],
        ['always', false, { ...base, approved: true, always: true }],
        ['always', true, { ...base, approved: true, always: true, everywhere: true }],
        ['always_changes', false, { ...base, approved: true, always: true, changes: true }],
        ['always_changes', true, { ...base, approved: true, always: true, changes: true, everywhere: true }],
        ['deny', false, { ...base, approved: false, always: false }],
        ['deny', true, { ...base, approved: false, always: false }],
    ])('%s, with every chat %s', async (choice, everywhere, body) => {
        useAlwaysEverywhere.setState({ on: everywhere });
        const { bodies } = await mount();
        await answer(choice);
        expect(bodies()).toEqual([body]);
        expect(pending()).toBeNull();
    });
});

describeNative('a request the PC asks again once the phone had given up on the connection', () => {
    const TEXT: StreamEvent = { type: 'chunk', content: 'Let me look.' };
    const asks = (id: string, path: string) => ({ type: 'permission_request', tool: 'write_file', confirm_id: id, timeout_seconds: 600, args: { file_path: path, content: 'Berth 4' } }) as unknown as StreamEvent;
    const mark = (id: string, chat = CHAT) => useChatStreamStore.getState().resolved[chat]?.[id]?.state;
    const pass = async (ms: number) => {
        // In steps: the fake clock can loop for good in one long jump, on a timer cleared meanwhile.
        for (let left = ms; left > 0; left -= 250) await act(async () => { await jest.advanceTimersByTimeAsync(Math.min(left, 250)); });
    };

    /** Shows `c1`, then loses the PC until every try is used up. `back` has it answer again, with `events`. */
    async function lose() {
        let events: StreamEvent[] | null = [TEXT, asks('c1', '/srv/old.txt')];
        const client = createFakeClient();
        client.attachToRun = async function* () {
            if (!events) throw new GaiaNetworkError('/api/chat/attach', new Error('unreachable'));
            yield* events;
            if (events.length) await new Promise<void>((resolve) => { drop = resolve; });
            throw new GaiaStreamDroppedError(new Error('reset'));
        };
        let drop = () => {};
        const deps = { client, queryClient: new QueryClient({ defaultOptions: { queries: { retry: false, gcTime: Infinity } } }) };
        await render(
            <SafeAreaProvider initialMetrics={{ frame: { x: 0, y: 0, width: 390, height: 844 }, insets: { top: 0, left: 0, right: 0, bottom: 0 } }}>
                <QueryClientProvider client={deps.queryClient}>
                    <GaiaClientProvider client={client}>
                        <ThemeProvider>
                            <Card />
                        </ThemeProvider>
                    </GaiaClientProvider>
                </QueryClientProvider>
            </SafeAreaProvider>,
        );
        await act(async () => attachTurn(deps, CHAT));
        await armed();
        expect(state?.prompt.id).toBe('c1');
        events = null;
        await act(async () => drop());
        await pass(20_000);
        expect(state).toBeNull();
        expect(readTurn(CHAT).error).toBeInstanceOf(GaiaUnreachableError);
        expect(mark('c1')).toBe('expired');
        return {
            back: async (...again: StreamEvent[]) => {
                events = again;
                await act(async () => attachTurn(deps, CHAT));
                await pass(20);
            },
            sent: () => client.confirmations.map(({ confirm_id, approved }) => [confirm_id, approved]),
        };
    }
    afterEach(() => detachTurn(CHAT));

    it('comes back as the PC now asks it, and is waited for from the start', async () => {
        const { back, sent } = await lose();
        await back(TEXT, asks('c1', '/srv/new.txt'));
        expect(state?.prompt.toolArgs).toMatchObject({ file_path: '/srv/new.txt' });
        await fireEvent.press(screen.getByTestId('perm-allow'));
        await pass(APPROVAL_ARM_MS - 70);
        await fireEvent.press(screen.getByTestId('perm-allow'));
        expect(sent()).toEqual([]);
        await pass(100);
        await fireEvent.press(screen.getByTestId('perm-allow'));
        await pass(20);
        expect(sent()).toEqual([['c1', true]]);
        expect(state).toBeNull();
        expect(mark('c1')).toBe('answered');
    });

    it.each<[string, StreamEvent[]]>([
        ['only the turn goes on', [TEXT]],
        ['another is asked', [TEXT, asks('c2', '/srv/other.txt')]],
        ['one without an id is asked', [TEXT, { ...asks('c1', '/srv/other.txt'), confirm_id: undefined } as StreamEvent]],
    ])('stays given up on when %s', async (_, events) => {
        const { back } = await lose();
        await back(...events);
        expect(mark('c1')).toBe('expired');
        expect(state?.prompt.confirmId).not.toBe('c1');
    });

    it('stays closed once answered, though the PC asks again', async () => {
        const { back, sent } = await lose();
        markPromptResolved(CHAT, 'c1', { state: 'answered' });
        await back(TEXT, asks('c1', '/srv/new.txt'));
        expect(state).toBeNull();
        expect(mark('c1')).toBe('answered');
        expect(sent()).toEqual([]);
    });

    const ended = (id: string) => ({ type: 'permission_resolved', confirm_id: id, approved: true }) as unknown as StreamEvent;

    it('reopens in its own chat only', async () => {
        const { back } = await lose();
        markPromptResolved('s2', 'c1', { state: 'expired' });
        await back(TEXT, asks('c1', '/srv/new.txt'));
        expect(mark('c1')).toBeUndefined();
        expect(mark('c1', 's2')).toBe('expired');
    });

    it('is given up on again once it ends elsewhere, in its own chat only', async () => {
        const { back, sent } = await lose();
        await back(TEXT, asks('c1', '/srv/new.txt'), ended('c1'));
        expect(state).toBeNull();
        expect(mark('c1')).toBe('expired');
        expect(mark('c1', 's2')).toBeUndefined();
        expect(sent()).toEqual([]);
    });

    it('stays answered when the PC then says it is over', async () => {
        const { back } = await lose();
        markPromptResolved(CHAT, 'c1', { state: 'answered' });
        await back(TEXT, asks('c1', '/srv/new.txt'), ended('c1'));
        expect(mark('c1')).toBe('answered');
    });

    it('closes by itself, with nothing sent, when its time is over', async () => {
        const { back, sent } = await lose();
        await pass(600_000);
        await back(TEXT, asks('c1', '/srv/new.txt'));
        expect(state).toBeNull();
        expect(mark('c1')).toBe('expired');
        expect(sent()).toEqual([]);
    });
});

describeNative("an answer for a connector's tool, with every chat on", () => {
    const CALL = {
        type: 'permission_request', tool: 'mcp_tides_tide_height', mcp_server: 'tides', mcp_server_label: 'Tide Tables', mcp_tool: 'tide_height',
        confirm_id: 'c1', timeout_seconds: 600, args: { harbour: 'Whitby' },
    };
    it.each([
        ["the PC's own agent", 'tide_height (tides)'],
        ['a relayed agent', 'mcp:tides:tide_height'],
    ])('sends Always for this chat only, from %s', async (_name, scope) => {
        useAlwaysEverywhere.setState({ on: true });
        const { bodies } = await mount(undefined, { ...CALL, always_scope: scope } as unknown as StreamEvent);
        expect(screen.queryByTestId('perm-everywhere')).toBeNull();
        await answer('always');
        expect(bodies()).toEqual([{ session_id: CHAT, confirm_id: 'c1', approved: true, always: true }]);
    });
});

describeNative('an answer the PC refuses', () => {
    const PLAIN = 'This request was too long to show whole, so it can only be denied.';
    it.each([
        ['409, plain text', 409, PLAIN],
        ['409, a code and a message', 409, { code: 'some_code', message: PLAIN }],
        ['422, a code and a message', 422, { code: 'some_code', message: PLAIN }],
        ['422, a list of fields', 422, [{ loc: ['body', 'confirm_id'], msg: PLAIN, type: 'missing' }]],
    ])('leaves the card up with its message, and Deny still works: %s', async (_, status, detail) => {
        const { bodies, answerWith } = await mount(() => jsonResponse({ detail }, status));
        await answer('once');
        expect(pending()).not.toBeNull();
        expect(screen.getByText(PLAIN)).toBeTruthy();
        expect(shown()).not.toMatch(/some_code|\[object|\{\\"/);
        answerWith(() => jsonResponse({ status: 'ok', approved: false, granted: null }));
        await armed();
        await fireEvent.press(screen.getByTestId('perm-deny'));
        await waitFor(() => expect(pending()).toBeNull());
        expect(bodies().at(-1)).toMatchObject({ approved: false });
    });

    it('leaves only Deny, with its own words, once the PC calls the request cut short', async () => {
        const said = 'This request was too long to show in full, so it can only be denied. Deny it and ask GAIA to do it in smaller steps.';
        const { answerWith } = await mount(() => jsonResponse({ detail: { code: 'request_cut_short', message: said } }, 409));
        let refusal: unknown;
        await act(async () => state!.onAnswer('once', (r) => { refusal = r; }));
        await waitFor(() => expect(screen.queryByTestId('perm-allow')).toBeNull());
        expect(refusal).toEqual({ line: 'mobileApp.voice.tooLong', open: true });
        const onlyDeny = () => {
            expect(screen.getByTestId('perm-cut-short')).toHaveTextContent(t('prompt.cutShort'));
            expect(shown()).not.toMatch(/request_cut_short|in full/);
            for (const id of ['perm-allow', 'perm-always', 'perm-always-changes']) expect(screen.queryByTestId(id)).toBeNull();
        };
        onlyDeny();
        // From then on, whatever happens to the next answer.
        answerWith(() => jsonResponse({ detail: 'busy' }, 503));
        await answer('deny');
        onlyDeny();
        answerWith(() => jsonResponse({ status: 'ok', approved: false, granted: null }));
        await armed();
        await fireEvent.press(screen.getByTestId('perm-deny'));
        await waitFor(() => expect(pending()).toBeNull());
    });

    it('shows why an answer needs the request it is for, and denies a request with no id', async () => {
        const said = 'An approval must name the request it answers. Open the chat and answer the request shown there.';
        const { bodies, answerWith } = await mount(() => jsonResponse({ detail: { code: 'approval_needs_id', message: said } }, 422), { ...EDIT, confirm_id: undefined } as unknown as StreamEvent);
        await answer('once');
        expect(screen.getByText(said)).toBeTruthy();
        expect(screen.getByTestId('perm-allow')).toBeTruthy();
        answerWith(() => jsonResponse({ status: 'ok', approved: false, granted: null }));
        await answer('deny');
        expect(bodies().at(-1)).toEqual({ session_id: CHAT, approved: false, always: false });
        expect(pending()).toBeNull();
    });

    it('does not say an answer may have gone through once the PC took none, for want of the request it is for', async () => {
        const { answerWith } = await mount(() => jsonResponse({ detail: { code: 'approval_needs_id', message: 'Name it.' } }, 422), { ...EDIT, confirm_id: undefined } as unknown as StreamEvent);
        await answer('once');
        expect(screen.getByText('Name it.')).toBeTruthy();
        expect(pending()).not.toBeNull();
        answerWith(() => jsonResponse({ detail: ENDED }, 404));
        const said: unknown[] = [];
        await act(async () => state!.onAnswer('deny', (r) => said.push(r)));
        await waitFor(() => expect(said).toEqual([{ line: 'notifications.answerExpired', open: true }]));
        await waitFor(() => expect(screen.getByText(ENDED)).toBeTruthy());
        await armed();
        await fireEvent.press(screen.getByTestId('perm-deny'));
        await waitFor(() => expect(pending()).toBeNull());
    });

    it('shows no raw data when the reason has no message', async () => {
        await mount(() => jsonResponse({ detail: { code: 'some_code' } }, 409));
        await answer('once');
        expect(screen.getByText(t('mobileApp.error.httpNoDetail'))).toBeTruthy();
        expect(shown()).not.toMatch(/some_code|\[object/);
    });

    it.each([
        ['an allow, then a deny', 'once', 409],
        ['a deny, then a deny', 'deny', 409],
        ['an allow, then a deny, once the turn is over', 'once', 404],
    ] as const)('closes a request the PC has already ended: %s', async (_, first, status) => {
        await mount(() => jsonResponse({ detail: ENDED }, status));
        await answer(first);
        // The first answer says so, since it may have been answered on the PC.
        expect(pending()).not.toBeNull();
        expect(screen.getByText(ENDED)).toBeTruthy();
        await armed();
        await fireEvent.press(screen.getByTestId('perm-deny'));
        await waitFor(() => expect(pending()).toBeNull());
        expect(useChatStreamStore.getState().resolved[CHAT]?.c1).toEqual({ state: 'expired' });
    });

    it.each([409, 404])('does not close as if denied when an allow may have gone through: its reply lost, then %i', async (status) => {
        const { answerWith } = await mount(() => {
            throw new TypeError('Network request failed');
        });
        await answer('once');
        expect(pending()).not.toBeNull();
        answerWith(() => jsonResponse({ detail: ENDED }, status));
        const said: unknown[] = [];
        await act(async () => state!.onAnswer('deny', (r) => said.push(r)));
        await waitFor(() => expect(screen.getByText(ENDED)).toBeTruthy());
        expect(said).toEqual([{ line: 'mobileApp.error.httpNoDetail', open: true }]);
        expect(pending()).not.toBeNull();
        // Told, the person can still close it, and the allow is not forgotten.
        await act(async () => state!.onAnswer('deny', (r) => said.push(r)));
        await waitFor(() => expect(pending()).toBeNull());
        expect(said.at(-1)).toEqual({ line: 'mobileApp.error.httpNoDetail', open: false });
    });

    it('keeps the card when the PC could not be reached, however often Deny is tapped', async () => {
        await mount(() => jsonResponse({ detail: 'busy' }, 503));
        await answer('deny');
        await answer('deny');
        expect(pending()).not.toBeNull();
    });
});

describeNative('a request too long to draw', () => {
    const lines = (count: number, length = 6) => Array.from({ length: count }, (_, i) => `${i}`.padEnd(length, 'x')).join('\n');
    const shell = (args: object, tool = 'run_shell_command') => ({ type: 'permission_request', tool, confirm_id: 'c1', timeout_seconds: 600, args, always_scope: 'run_shell_command:x' }) as unknown as StreamEvent;
    const encoded = (text: string) => Buffer.from(text, 'utf16le').toString('base64');

    it.each([
        ['a command of 501 lines', shell({ command: lines(501) })],
        ['a command of 6,000 lines', shell({ command: lines(6000) })],
        ['fewer lines that wrap to over 1,000 rows', shell({ command: lines(400, 120) })],
        ['one line that wraps to over 1,000 rows', shell({ command: 'x'.repeat(40_001) })],
        ['two texts that are too long together', shell({ command: `echo ${lines(300)}`, note: lines(300, 120) })],
        ['an encoded command', shell({ command: `powershell -EncodedCommand ${encoded(lines(600))}` })],
        ['code', shell({ code: lines(501) }, 'run_python')],
        ...(['check', 'prompt', 'say'] as const).map((field): [string, StreamEvent] => [`an automation's ${field}`, shell({ name: 'Tidy', every: '1h', [field]: lines(501, 1) }, 'create_automation')]),
        ["an event's description", shell({ title: 'Lunch', start: '2026-12-24T12:00:00Z', end: '2026-12-24T13:00:00Z', description: lines(501, 1) }, 'calendar/create_calendar_event')],
        ['a list of files', shell({ folder: '/srv', files: Array.from({ length: 501 }, (_, i) => ({ path: `/srv/${i}.md`, content: 'x' })) }, 'write_files')],
        ['files whose paths wrap to over 1,000 rows', shell({ folder: '/srv', files: Array.from({ length: 400 }, (_, i) => ({ path: `/srv/${'x'.repeat(110)}${i}.md`, content: 'x' })) }, 'write_files')],
        ["the name of a connector's tool", { ...shell({ harbour: 'Whitby' }, 'mcp_tides_x'), mcp_server: 'tides', mcp_tool: 'x'.repeat(40_001) } as unknown as StreamEvent],
        ['the name of a connector', { ...shell({ harbour: 'Whitby' }, 'mcp_tides_x'), mcp_server: 'tides', mcp_server_label: 'x'.repeat(40_001), mcp_tool: 'x' } as unknown as StreamEvent],
        ['the name of a tool with no title of its own', shell({ size: 3 }, `frob_${'x'.repeat(40_001)}`)],
        ['the arguments of a tool the app does not know', shell({ rows: Array.from({ length: 501 }, (_, i) => i) }, 'mcp_board_update')],
    ])('shows its beginning and offers only Deny, which works at once: %s', async (_, asked) => {
        const { bodies } = await mount(undefined, asked);
        expect(screen.getByTestId('perm-cut-short')).toBeTruthy();
        expect(screen.queryByTestId('perm-allow')).toBeNull();
        expect(screen.queryByTestId('perm-always')).toBeNull();
        expect(screen.queryByTestId('perm-loading')).toBeNull();
        expect(screen.queryAllByTestId('perm-code-line').length).toBeLessThanOrEqual(40);
        expect(JSON.stringify(screen.toJSON())).not.toMatch(/x{1000}/);
        // The lines of the beginning are not the lines left of the request.
        const box = screen.getByTestId('perm-preview-scroll');
        await fireEvent(box, 'layout', { nativeEvent: { layout: { x: 0, y: 0, width: 342, height: 100 } } });
        await fireEvent(box, 'contentSizeChange', 342, 9000);
        expect(screen.queryByTestId('perm-preview-more')).toBeNull();
        expect(screen.queryByTestId('perm-allow')).toBeNull();
        await armed();
        await fireEvent.press(screen.getByTestId('perm-deny'));
        await waitFor(() => expect(pending()).toBeNull());
        expect(bodies()).toEqual([{ session_id: CHAT, confirm_id: 'c1', approved: false, always: false }]);
    });

    it.each([
        ['500 lines', shell({ command: lines(500) })],
        ['1,000 rows', shell({ command: lines(500, 80) })],
    ])('keeps Allow for one at the limit, with all of it: %s', async (_, asked) => {
        await mount(undefined, asked);
        expect(screen.queryByTestId('perm-cut-short')).toBeNull();
        expect(screen.getByTestId('perm-allow')).toBeTruthy();
        expect(state?.prompt.toolArgs).toEqual((asked as unknown as { args: object }).args);
    });

    it('takes a Deny while the rest is still being drawn', async () => {
        const { bodies } = await mount(undefined, shell({ command: lines(500) }));
        await armed();
        expect(screen.getByTestId('perm-loading')).toBeTruthy();
        await fireEvent.press(screen.getByTestId('perm-deny'));
        await waitFor(() => expect(pending()).toBeNull());
        expect(bodies()).toHaveLength(1);
    });
});
