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
import { useChatStreamStore } from '@/state/chatStreams';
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
                        <NotificationCenterScreen onBack={jest.fn()} onOpenChat={jest.fn()} />
                    </ThemeProvider>
                </GaiaClientProvider>
            </QueryClientProvider>
        </SafeAreaProvider>,
    );
    return calls;
}

const armed = () => act(async () => { await new Promise((resolve) => setTimeout(resolve, APPROVAL_ARM_MS + 50)); });
const confirms = (calls: RecordedCall[]) => calls.filter((c) => c.url.endsWith('/api/chat/confirm-tool'));

afterEach(() => {
    useNotificationStore.setState({ items: [], filter: null });
    useChatStreamStore.setState({ turns: {} } as never);
});

describeNative('NTF-04: Approve and Deny in the notification center', () => {
    it('a press before the arm wait is over sends nothing', async () => {
        const calls = await mount();
        await fireEvent.press(screen.getByTestId('ntf-approve'));
        await fireEvent.press(screen.getByTestId('ntf-deny'));
        await armed();
        expect(confirms(calls)).toEqual([]);
        expect(screen.getByTestId('ntf-approve')).toBeTruthy();
    });

    it('shows Approve and Deny disabled during the arm wait and enabled after it', async () => {
        await mount();
        expect(screen.getByTestId('ntf-approve').props.accessibilityState?.disabled ?? screen.getByTestId('ntf-approve').props['aria-disabled']).toBeTruthy();
        expect(screen.getByTestId('ntf-deny').props.accessibilityState?.disabled ?? screen.getByTestId('ntf-deny').props['aria-disabled']).toBeTruthy();
        await armed();
        expect(screen.getByTestId('ntf-approve').props['aria-disabled']).toBeFalsy();
        expect(screen.getByTestId('ntf-deny').props['aria-disabled']).toBeFalsy();
    });

    it('Approve posts approved:true for that request id and the item leaves the pending state', async () => {
        const calls = await mount();
        await armed();
        await fireEvent.press(screen.getByTestId('ntf-approve'));
        await waitFor(() => expect(confirms(calls)).toHaveLength(1));
        expect(confirms(calls)[0]).toMatchObject({ method: 'POST', url: `${BASE}/api/chat/confirm-tool`, headers: { Authorization: 'Bearer tok-1' } });
        expect(JSON.parse(confirms(calls)[0]!.body as string)).toEqual({ session_id: 's-chat', approved: true, always: false, confirm_id: 'confirm-1' });
        await waitFor(() => expect(screen.queryByTestId('ntf-approve')).toBeNull());
        expect(screen.queryByTestId('ntf-deny')).toBeNull();
        expect(screen.getByText(t('notifications.approved'))).toBeTruthy();
    });

    it('Deny posts approved:false for that request id and the item leaves the pending state', async () => {
        const calls = await mount();
        await armed();
        await fireEvent.press(screen.getByTestId('ntf-deny'));
        await waitFor(() => expect(confirms(calls)).toHaveLength(1));
        expect(confirms(calls)[0]).toMatchObject({ method: 'POST', url: `${BASE}/api/chat/confirm-tool` });
        expect(JSON.parse(confirms(calls)[0]!.body as string)).toEqual({ session_id: 's-chat', approved: false, always: false, confirm_id: 'confirm-1' });
        await waitFor(() => expect(screen.queryByTestId('ntf-deny')).toBeNull());
        expect(screen.getByText(t('notifications.denied'))).toBeTruthy();
    });

    it('an ask from a chat this phone is not streaming still shows Approve and Deny, and answers with its ids', async () => {
        const calls = await mount('permission-two-live', false);
        expect(screen.getAllByTestId('ntf-approve')).toHaveLength(2);
        expect(screen.queryByText(t('prompt.expired'))).toBeNull();
        await armed();
        await fireEvent.press(screen.getAllByTestId('ntf-approve')[1]!);
        await waitFor(() => expect(confirms(calls)).toHaveLength(1));
        expect(JSON.parse(confirms(calls)[0]!.body as string)).toEqual({ session_id: 's-chat-2', approved: true, always: false, confirm_id: 'confirm-2' });
    });

    it.each([{ status: 404 }, { status: 409 }])('a $status refusal says answerExpired, marks the row read and hides the buttons', async ({ status }) => {
        await mount('permission-pending', false, () => jsonResponse({ detail: 'That permission prompt is no longer waiting for an answer.' }, status));
        const ask = () => useNotificationStore.getState().items.find((n) => n.confirmId === 'confirm-1');
        expect(ask()?.read).toBe(false);
        await armed();
        await fireEvent.press(screen.getByTestId('ntf-approve'));
        expect(await screen.findByText(t('notifications.answerExpired'))).toBeTruthy();
        expect(screen.queryByText(t('prompt.expired'))).toBeNull();
        expect(screen.queryByTestId('ntf-approve')).toBeNull();
        expect(screen.queryByTestId('ntf-deny')).toBeNull();
        await waitFor(() => expect(ask()?.read).toBe(true));
    });

    it('an ask older than the PC\'s confirmation timeout shows the expired caption and no buttons', async () => {
        await mount('permission-expired', false);
        expect(screen.getByText(t('prompt.expired'))).toBeTruthy();
        expect(screen.queryByText(t('notifications.answerExpired'))).toBeNull();
        expect(screen.queryByTestId('ntf-approve')).toBeNull();
    });
});
