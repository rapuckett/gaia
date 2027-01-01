// Copyright(C) 2026 Advanced Micro Devices, Inc. All rights reserved.
// SPDX-License-Identifier: MIT

import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { act, fireEvent, render, screen, waitFor } from '@testing-library/react-native';
import { Platform } from 'react-native';
import { SafeAreaProvider } from 'react-native-safe-area-context';

import { APPROVAL_ARM_MS } from '@webui/utils/permissionPrompts.core';

import { createHttpClient } from '@/api/http';
import { GaiaClientProvider } from '@/data';
import { translator } from '@/i18n/useT';
import { markPromptResolved, useChatStreamStore } from '@/state/chatStreams';
import { useNotificationStore } from '@/state/notifications';
import { createRecordingFetch, jsonResponse, type RecordedCall } from '@/test-support/fakeFetch';
import { ThemeProvider } from '@/ui';

import { NOTIFICATION_SCENES, resolveSceneItems } from './devScenes';
import { NotificationCenterScreen } from './NotificationCenterScreen';

jest.mock('expo-font', () => ({ useFonts: () => [true, null] }));
jest.mock('expo-constants', () => ({ __esModule: true, default: { expoConfig: { version: 'test' } } }));

// The PC's route (src/gaia/ui/routers/chat.py `confirm_tool`, model ToolConfirmRequest): POST /api/chat/confirm-tool
// with session_id, approved, always and confirm_id. Those four names match the phone's body. The PC also accepts an
// optional `source: "notification"` that only changes its audit line; the phone leaves it out, which is harmless.

const describeNative = Platform.OS === 'web' ? describe.skip : describe;
const t = translator('en');
const BASE = 'http://192.168.1.20:4200';

const onOpenChat = jest.fn();

async function mount(scene = 'permission-pending', streaming = true, answer: () => ReturnType<typeof jsonResponse> = () => jsonResponse({ status: 'ok', approved: true, granted: null })) {
    const { fetch, calls } = createRecordingFetch(answer);
    const client = createHttpClient({ baseUrl: BASE, token: 'tok-1', fetch });
    const spec = NOTIFICATION_SCENES[scene]!;
    useNotificationStore.setState({ items: resolveSceneItems(spec, t), filter: spec.filter ?? null });
    useChatStreamStore.setState({ turns: streaming ? { 's-chat': { pendingPermission: { confirm_id: 'confirm-1' } } } : {} } as never);
    await render(
        <SafeAreaProvider initialMetrics={{ frame: { x: 0, y: 0, width: 390, height: 800 }, insets: { top: 0, left: 0, right: 0, bottom: 0 } }}>
            <QueryClientProvider client={new QueryClient({ defaultOptions: { queries: { retry: false } } })}>
                <GaiaClientProvider client={client}>
                    <ThemeProvider>
                        <NotificationCenterScreen onBack={jest.fn()} onOpenChat={onOpenChat} />
                    </ThemeProvider>
                </GaiaClientProvider>
            </QueryClientProvider>
        </SafeAreaProvider>,
    );
    return calls;
}

const armed = () => act(async () => { jest.advanceTimersByTime(APPROVAL_ARM_MS + 50); });
const confirms = (calls: RecordedCall[]) => calls.filter((c) => c.url.endsWith('/api/chat/confirm-tool'));

beforeEach(() => jest.useFakeTimers());
afterEach(() => {
    jest.useRealTimers();
    onOpenChat.mockClear();
    useNotificationStore.setState({ items: [], filter: null });
    useChatStreamStore.setState({ turns: {}, resolved: {} });
});

const disabled = (id: string) => !!(screen.getByTestId(id).props.accessibilityState?.disabled ?? screen.getByTestId(id).props['aria-disabled']);

describeNative('NTF-04: an approval in the notification center', () => {
    it.each(['permission-pending', 'permission-two-live'])('never offers Approve, only Open chat and Deny: %s', async (scene) => {
        await mount(scene, false);
        expect(screen.queryByText(t('notifications.approve'))).toBeNull();
        expect(screen.queryAllByTestId('ntf-approve')).toHaveLength(0);
        expect(screen.getAllByTestId('ntf-open-chat')).toHaveLength(screen.getAllByTestId('ntf-deny').length);
    });

    it('Open chat marks it read and opens its chat, sending nothing', async () => {
        const calls = await mount();
        await fireEvent.press(screen.getByTestId('ntf-open-chat'));
        expect(onOpenChat.mock.calls).toEqual([['s-chat']]);
        expect(useNotificationStore.getState().items.find((n) => n.confirmId === 'confirm-1')?.read).toBe(true);
        await armed();
        expect(confirms(calls)).toEqual([]);
    });

    it('holds Deny during the arm wait', async () => {
        const calls = await mount();
        expect(disabled('ntf-deny')).toBe(true);
        await fireEvent.press(screen.getByTestId('ntf-deny'));
        await armed();
        expect(confirms(calls)).toEqual([]);
        expect(disabled('ntf-deny')).toBe(false);
    });

    it('Deny posts approved:false for that request id and the item leaves the pending state', async () => {
        const calls = await mount();
        await armed();
        await fireEvent.press(screen.getByTestId('ntf-deny'));
        await waitFor(() => expect(confirms(calls)).toHaveLength(1));
        expect(confirms(calls)[0]).toMatchObject({ method: 'POST', url: `${BASE}/api/chat/confirm-tool`, headers: { Authorization: 'Bearer tok-1' } });
        expect(JSON.parse(confirms(calls)[0]!.body as string)).toEqual({ session_id: 's-chat', approved: false, always: false, confirm_id: 'confirm-1' });
        await waitFor(() => expect(screen.queryByTestId('ntf-deny')).toBeNull());
        expect(screen.queryByTestId('ntf-open-chat')).toBeNull();
        expect(screen.getByText(t('notifications.denied'))).toBeTruthy();
    });

    it('never calls it expired while its own Deny is on the way, though the stream hears first that it is over', async () => {
        let reply = (_: ReturnType<typeof jsonResponse>) => {};
        await mount('permission-pending', true, () => new Promise((resolve) => { reply = resolve; }) as never);
        await armed();
        await fireEvent.press(screen.getByTestId('ntf-deny'));
        await act(async () => {
            useChatStreamStore.setState({ turns: {} });
            markPromptResolved('s-chat', 'confirm-1', { state: 'expired' });
        });
        expect(screen.queryByText(t('prompt.expired'))).toBeNull();
        await act(async () => reply(jsonResponse({ status: 'ok', approved: false, granted: null })));
        await waitFor(() => expect(screen.getByText(t('notifications.denied'))).toBeTruthy());
        expect(screen.queryByText(t('prompt.expired'))).toBeNull();
    });

    it('an ask from a chat this phone is not streaming still shows both, and answers with its ids', async () => {
        const calls = await mount('permission-two-live', false);
        expect(screen.getAllByTestId('ntf-deny')).toHaveLength(2);
        expect(screen.queryByText(t('prompt.expired'))).toBeNull();
        await armed();
        await fireEvent.press(screen.getAllByTestId('ntf-deny')[1]!);
        await waitFor(() => expect(confirms(calls)).toHaveLength(1));
        expect(JSON.parse(confirms(calls)[0]!.body as string)).toEqual({ session_id: 's-chat-2', approved: false, always: false, confirm_id: 'confirm-2' });
    });

    it.each([{ status: 404 }, { status: 409 }])('a $status refusal says answerExpired, marks the row read and hides the buttons', async ({ status }) => {
        await mount('permission-pending', false, () => jsonResponse({ detail: 'That permission prompt is no longer waiting for an answer.' }, status));
        const ask = () => useNotificationStore.getState().items.find((n) => n.confirmId === 'confirm-1');
        expect(ask()?.read).toBe(false);
        await armed();
        await fireEvent.press(screen.getByTestId('ntf-deny'));
        expect(await screen.findByText(t('notifications.answerExpired'))).toBeTruthy();
        expect(screen.queryByText(t('prompt.expired'))).toBeNull();
        expect(screen.queryByTestId('ntf-open-chat')).toBeNull();
        expect(screen.queryByTestId('ntf-deny')).toBeNull();
        await waitFor(() => expect(ask()?.read).toBe(true));
    });

    it('an ask older than the PC\'s confirmation timeout shows the expired caption and no buttons', async () => {
        await mount('permission-expired', false);
        expect(screen.getByText(t('prompt.expired'))).toBeTruthy();
        expect(screen.queryByText(t('notifications.answerExpired'))).toBeNull();
        expect(screen.queryByTestId('ntf-open-chat')).toBeNull();
        expect(screen.queryByTestId('ntf-deny')).toBeNull();
    });
});
