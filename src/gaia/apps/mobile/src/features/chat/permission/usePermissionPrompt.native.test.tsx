// Copyright(C) 2026 Advanced Micro Devices, Inc. All rights reserved.
// SPDX-License-Identifier: MIT

import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { act, fireEvent, render, screen, waitFor } from '@testing-library/react-native';
import { Platform } from 'react-native';
import { SafeAreaProvider } from 'react-native-safe-area-context';

import { APPROVAL_ARM_MS } from '@webui/utils/permissionPrompts.core';

import type { StreamEvent } from '@/api/client.types';
import { createHttpClient } from '@/api/http';
import { GaiaClientProvider } from '@/data';
import { translator } from '@/i18n/useT';
import { useAlwaysEverywhere } from '@/state/alwaysEverywhere';
import { applyEvent, IDLE_TURN, readTurn, useChatStreamStore } from '@/state/chatStreams';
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
    state = usePermissionPrompt(CHAT);
    return state ? <PermissionPrompt key={state.prompt.id} {...state} /> : null;
}

async function mount(answer: () => ReturnType<typeof jsonResponse> = () => jsonResponse({ status: 'ok', approved: true, granted: null })) {
    let reply = answer;
    const { fetch, calls } = createRecordingFetch((url: string) => (url.endsWith('/api/chat/confirm-tool') ? reply() : jsonResponse({})));
    useChatStreamStore.setState({ turns: { [CHAT]: applyEvent({ ...IDLE_TURN, status: 'streaming' }, EDIT) }, resolved: {} });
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
    await act(async () => state!.onAnswer(choice));
    await waitFor(() => expect(state?.busy ?? false).toBe(false));
};
const armed = () => act(async () => { await new Promise((resolve) => setTimeout(resolve, APPROVAL_ARM_MS + 50)); });
const shown = () => JSON.stringify(screen.toJSON());
const pending = () => readTurn(CHAT).pendingPermission;

afterEach(() => {
    useAlwaysEverywhere.setState({ on: false });
    useChatStreamStore.setState({ turns: {}, resolved: {} });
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

    it('keeps the card when the PC could not be reached, however often Deny is tapped', async () => {
        await mount(() => jsonResponse({ detail: 'busy' }, 503));
        await answer('deny');
        await answer('deny');
        expect(pending()).not.toBeNull();
    });
});
