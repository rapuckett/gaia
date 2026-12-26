// Copyright(C) 2026 Advanced Micro Devices, Inc. All rights reserved.
// SPDX-License-Identifier: MIT

import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { act, fireEvent, render, screen, waitFor } from '@testing-library/react-native';
import { Platform } from 'react-native';
import { SafeAreaProvider } from 'react-native-safe-area-context';

import { createHttpClient } from '@/api/http';
import type { Automation, Schedule } from '@/api/client.types';
import { GaiaClientProvider } from '@/data';
import { openChat } from '@/features/nav/navigation';
import { createRecordingFetch, jsonResponse } from '@/test-support/fakeFetch';
import { SheetScope, ThemeProvider } from '@/ui';

import { SCHEDULE_SCENES } from './devScenes';
import { SchedulesScreen } from './SchedulesScreen';

jest.mock('expo-constants', () => ({ __esModule: true, default: { expoConfig: { version: 'test' } } }));
jest.mock('expo-router', () => ({
    useIsFocused: () => true,
    useNavigation: () => ({ canGoBack: () => false, goBack: jest.fn(), openDrawer: jest.fn(), toggleDrawer: jest.fn(), getParent: () => undefined }),
}));

const describeNative = Platform.OS === 'web' ? describe.skip : describe;
const BASE = 'http://192.168.1.20:4200';
const DAILY: Schedule = SCHEDULE_SCENES.list.data.schedules![0]!;
const RUNS = [{ id: 'r1', task_id: 'x', executed_at: '2026-11-23T08:00:00Z', result: 'Four unread emails', error: null }];

/** The real HTTP client against a fake PC that keeps one schedule's status and the reminders made in chat. */
async function mountScreen(onOpenChat: (id: string) => void = () => {}, chat: Automation[] = [], staleSchedules = false) {
    let status: Schedule['status'] = DAILY.status;
    const { fetch, calls } = createRecordingFetch((call) => {
        const url = call.url.slice(BASE.length);
        if (url === '/api/automations') return jsonResponse({ automations: chat });
        if (call.method === 'PUT') {
            status = (JSON.parse(call.body!) as { status: Schedule['status'] }).status;
            return jsonResponse({ ...DAILY, status });
        }
        if (url.endsWith('/run')) return jsonResponse({ ...DAILY, running: true });
        if (url.includes('/results')) return jsonResponse({ results: RUNS, total: 1 });
        return jsonResponse({ schedules: [{ ...DAILY, status: staleSchedules ? DAILY.status : status }], total: 1 });
    });
    const client = createHttpClient({ baseUrl: BASE, token: null, fetch });
    const queryClient = new QueryClient({ defaultOptions: { queries: { retry: false, gcTime: Infinity } } });
    await render(
        <QueryClientProvider client={queryClient}>
            <GaiaClientProvider client={client}>
                <SafeAreaProvider initialMetrics={{ frame: { x: 0, y: 0, width: 390, height: 800 }, insets: { top: 0, left: 0, right: 0, bottom: 0 } }}>
                    <ThemeProvider>
                        <SheetScope>
                            <SchedulesScreen onOpenUnreadImages={() => undefined} onOpenChat={onOpenChat} onOpenAutomations={() => {}} />
                        </SheetScope>
                    </ThemeProvider>
                </SafeAreaProvider>
            </GaiaClientProvider>
        </QueryClientProvider>,
    );
    return { calls, queryClient };
}

describeNative('SCH-06 tapping a schedule card opens its chat', () => {
    it('SCH-06: the card tap replaces the route with that schedule chat', async () => {
        const router = { replace: jest.fn() } as unknown as Parameters<typeof openChat>[0];
        await mountScreen((id) => openChat(router, id));
        await fireEvent.press(await screen.findByTestId(`schedule-card-${DAILY.name}`));
        expect(router.replace).toHaveBeenCalledWith({ pathname: '/chat/[id]', params: { id: DAILY.session_id } });
        expect(screen.queryByText('Open Chat')).toBeNull();
        expect(screen.getByTestId(`schedule-card-${DAILY.name}`).props.accessibilityHint).toBe('Opens its chat');
    });
});

describeNative('SCH-07 Run now', () => {
    it('SCH-07: Run now posts to that schedule run endpoint with no body', async () => {
        const { calls } = await mountScreen();
        await fireEvent.press(await screen.findByTestId(`schedule-run-${DAILY.name}`));
        await waitFor(() => expect(calls.some((c) => c.method === 'POST')).toBe(true));
        const post = calls.find((c) => c.method === 'POST')!;
        expect(post.url).toBe(`${BASE}/api/schedules/${DAILY.name}/run`);
        expect(post.body).toBeUndefined();
    });
});

describeNative('SCH-08 Pause and Resume', () => {
    it('SCH-08: Pause then Resume PUT the new status, and the pill and label flip', async () => {
        const { calls } = await mountScreen();
        expect(await screen.findByText('Active')).toBeTruthy();
        await fireEvent.press(screen.getByText('Pause'));
        expect(await screen.findByText('Paused')).toBeTruthy();
        expect(screen.getByText('Resume')).toBeTruthy();
        await fireEvent.press(screen.getByText('Resume'));
        expect(await screen.findByText('Active')).toBeTruthy();
        expect(screen.getByText('Pause')).toBeTruthy();
        const puts = calls.filter((c) => c.method === 'PUT');
        expect(puts.map((c) => [c.url, JSON.parse(c.body!)])).toEqual([
            [`${BASE}/api/schedules/${DAILY.name}`, { status: 'paused' }],
            [`${BASE}/api/schedules/${DAILY.name}`, { status: 'active' }],
        ]);
    });
});

describeNative('two quick Pause taps', () => {
    it('says why when the first is refused, though the second succeeded', async () => {
        const other = { ...DAILY, id: 'other', name: 'Weekly' };
        let refuse!: () => void;
        const { fetch } = createRecordingFetch((call) => {
            const url = call.url.slice(BASE.length);
            if (url === '/api/automations') return jsonResponse({ automations: [] });
            return jsonResponse({ schedules: [DAILY, other], total: 2 });
        });
        const client = createHttpClient({ baseUrl: BASE, token: null, fetch });
        jest.spyOn(client, 'updateScheduleStatus').mockImplementation((name, status) =>
            name === DAILY.name ? new Promise((_yes, no) => (refuse = () => no(new Error('The PC said no.')))) : Promise.resolve({ ...other, status: status as Schedule['status'] }),
        );
        await render(
            <QueryClientProvider client={new QueryClient({ defaultOptions: { queries: { retry: false, gcTime: Infinity } } })}>
                <GaiaClientProvider client={client}>
                    <SafeAreaProvider initialMetrics={{ frame: { x: 0, y: 0, width: 390, height: 800 }, insets: { top: 0, left: 0, right: 0, bottom: 0 } }}>
                        <ThemeProvider>
                            <SheetScope>
                                <SchedulesScreen onOpenUnreadImages={() => undefined} onOpenChat={() => {}} onOpenAutomations={() => {}} />
                            </SheetScope>
                        </ThemeProvider>
                    </SafeAreaProvider>
                </GaiaClientProvider>
            </QueryClientProvider>,
        );
        await screen.findAllByText('Pause');
        await fireEvent.press(screen.getAllByText('Pause')[0]!);
        await fireEvent.press(screen.getAllByText('Pause')[0]!);
        await act(async () => refuse());
        expect(await screen.findByText(/The PC said no/)).toBeTruthy();
        expect(screen.getByText('Active')).toBeTruthy();
    });
});

describeNative('SCH-10 Past runs', () => {
    it('SCH-10: opening Past runs reads that schedule results and lists them', async () => {
        const { calls } = await mountScreen();
        await fireEvent.press(await screen.findByText('Past runs'));
        expect(await screen.findByText('Four unread emails')).toBeTruthy();
        const read = calls.find((c) => c.url.includes('/results'))!;
        expect(read).toMatchObject({ url: `${BASE}/api/schedules/${DAILY.name}/results?limit=20`, method: 'GET' });
    });
});

describeNative('the empty list', () => {
    it('shows the clock empty state with a New schedule button that opens the create sheet', async () => {
        const { fetch } = createRecordingFetch(() => jsonResponse({ schedules: [], total: 0 }));
        const client = createHttpClient({ baseUrl: BASE, token: null, fetch });
        await render(
            <QueryClientProvider client={new QueryClient()}>
                <GaiaClientProvider client={client}>
                    <SafeAreaProvider initialMetrics={{ frame: { x: 0, y: 0, width: 390, height: 800 }, insets: { top: 0, left: 0, right: 0, bottom: 0 } }}>
                        <ThemeProvider>
                            <SheetScope>
                                <SchedulesScreen onOpenUnreadImages={() => undefined} onOpenChat={() => {}} onOpenAutomations={() => {}} />
                            </SheetScope>
                        </ThemeProvider>
                    </SafeAreaProvider>
                </GaiaClientProvider>
            </QueryClientProvider>,
        );
        expect(await screen.findByTestId('schedules-empty')).toBeTruthy();
        expect(screen.getByText('No scheduled tasks yet')).toBeTruthy();
        expect(screen.getByText('Make one to have GAIA run a job for you on a schedule, like a morning summary.')).toBeTruthy();
        expect(screen.queryByTestId('schedules-new')).toBeNull();
        await fireEvent.press(screen.getByTestId('schedules-empty-new'));
        expect(await screen.findByText('Create schedule')).toBeTruthy();
    });
});

const STRETCH: Automation = {
    id: 'a1b2c3d4', name: 'Stretch break', kind: 'reminder', heartbeat: false, paused: false, every_seconds: 86400, next_at: 1794906000, last_run_at: 0, runs: 0,
    prompt: '', say: 'Time to stretch.', check: '', quiet: '', days: '', failures: 0,
};

describeNative('SCH-15 schedules made in chat', () => {
    it('SCH-15: lists a chat reminder beside the schedules, labelled as made in chat', async () => {
        await mountScreen(() => {}, [STRETCH]);
        expect(await screen.findByTestId(`chat-schedule-${STRETCH.id}`)).toBeTruthy();
        expect(screen.getByText('Stretch break')).toBeTruthy();
        expect(screen.getByText('Time to stretch.')).toBeTruthy();
        expect(screen.getByTestId(`chat-schedule-origin-${STRETCH.id}`).props.accessibilityLabel).toBe('Reminder. GAIA set this up when you asked in chat.');
        expect(screen.getByTestId(`schedule-card-${DAILY.name}`)).toBeTruthy();
    });

    it('SCH-15: Pause posts to that automation, and Delete holds for Undo, then calls DELETE', async () => {
        const { calls } = await mountScreen(() => {}, [STRETCH]);
        await fireEvent.press(await screen.findByTestId(`chat-schedule-toggle-${STRETCH.id}`));
        await waitFor(() => expect(calls.some((c) => c.method === 'POST' && c.url === `${BASE}/api/automations/${STRETCH.id}/pause`)).toBe(true));
        await fireEvent.press(screen.getByTestId(`chat-schedule-delete-${STRETCH.id}`));
        expect(await screen.findByText(/Deleted .*Stretch break/)).toBeTruthy();
        expect(screen.queryByTestId(`chat-schedule-${STRETCH.id}`)).toBeNull();
        expect(calls.some((c) => c.method === 'DELETE')).toBe(false);
        await waitFor(() => expect(calls.some((c) => c.method === 'DELETE' && c.url === `${BASE}/api/automations/${STRETCH.id}`)).toBe(true), { timeout: 15_000 });
    });
});

// A landing runner is loaded: every wait here is on state, with a long limit.
jest.setTimeout(90_000);
const WAIT = { timeout: 45_000 };
const reads = (calls: { method?: string; url: string }[], path: string) => calls.filter((c) => c.method === 'GET' && c.url === `${BASE}${path}`).length;

describeNative('SCH-15 a change survives a list read that predates it', () => {
    it('SCH-15: a paused chat reminder stays paused when the next list still says active', async () => {
        const { calls } = await mountScreen(() => {}, [STRETCH]);
        const toggle = await screen.findByTestId(`chat-schedule-toggle-${STRETCH.id}`);
        const before = reads(calls, '/api/automations');
        await fireEvent.press(toggle);
        await waitFor(() => expect(reads(calls, '/api/automations')).toBeGreaterThan(before), WAIT);
        await waitFor(() => expect(calls.some((c) => c.url.endsWith('/pause'))).toBe(true), WAIT);
        expect(screen.getByText('Resume')).toBeTruthy();
        expect(screen.getByTestId(`chat-schedule-toggle-${STRETCH.id}`)).toBeTruthy();
        expect(screen.queryAllByText('Pause').length).toBe(1);
    });

    it('SCH-15: a paused schedule stays paused when the next list still says active', async () => {
        const { calls, queryClient } = await mountScreen(() => {}, [], true);
        const pause = await screen.findByText('Pause');
        const before = reads(calls, '/api/schedules');
        await fireEvent.press(pause);
        await waitFor(() => expect(calls.some((c) => c.method === 'PUT')).toBe(true), WAIT);
        await waitFor(() => expect(reads(calls, '/api/schedules')).toBeGreaterThan(before), WAIT);
        await act(() => queryClient.refetchQueries({ queryKey: ['schedules'] }));
        expect(screen.getByText('Resume')).toBeTruthy();
        expect(screen.getByText('Paused')).toBeTruthy();
    });

    it('SCH-15: a deleted chat reminder stays gone when the next list still has it', async () => {
        const { calls, queryClient } = await mountScreen(() => {}, [STRETCH]);
        const before = reads(calls, '/api/automations');
        await fireEvent.press(await screen.findByTestId(`chat-schedule-delete-${STRETCH.id}`));
        await waitFor(() => expect(calls.some((c) => c.method === 'DELETE')).toBe(true), WAIT);
        await waitFor(() => expect(reads(calls, '/api/automations')).toBeGreaterThan(before), WAIT);
        await act(() => queryClient.refetchQueries({ queryKey: ['automations'] }));
        expect(screen.queryByTestId(`chat-schedule-${STRETCH.id}`)).toBeNull();
    });

    it('SCH-15: a deleted schedule stays gone after its Undo runs out, and Undo before that restores it', async () => {
        const { calls, queryClient } = await mountScreen(() => {}, [], true);
        await fireEvent.press(await screen.findByTestId(`schedule-more-${DAILY.name}`));
        await fireEvent.press(await screen.findByTestId(`schedule-delete-${DAILY.name}`));
        expect(await screen.findByText('Undo')).toBeTruthy();
        expect(screen.queryByTestId(`schedule-card-${DAILY.name}`)).toBeNull();
        await fireEvent.press(screen.getByText('Undo'));
        expect(await screen.findByTestId(`schedule-card-${DAILY.name}`)).toBeTruthy();
        expect(calls.some((c) => c.method === 'DELETE')).toBe(false);

        await fireEvent.press(screen.getByTestId(`schedule-more-${DAILY.name}`));
        await fireEvent.press(await screen.findByTestId(`schedule-delete-${DAILY.name}`));
        await waitFor(() => expect(calls.some((c) => c.method === 'DELETE')).toBe(true), { timeout: 45_000 });
        await act(() => queryClient.refetchQueries({ queryKey: ['schedules'] }));
        expect(screen.queryByTestId(`schedule-card-${DAILY.name}`)).toBeNull();
    });
});

describeNative('SCH-15 a chat reminder held for Undo', () => {
    it('SCH-15: stays hidden when the list is read again, and Undo brings it back with nothing sent', async () => {
        const { calls, queryClient } = await mountScreen(() => {}, [STRETCH]);
        await fireEvent.press(await screen.findByTestId(`chat-schedule-delete-${STRETCH.id}`));
        await act(() => queryClient.refetchQueries({ queryKey: ['automations'] }));
        expect(screen.queryByTestId(`chat-schedule-${STRETCH.id}`)).toBeNull();
        await fireEvent.press(screen.getByText('Undo'));
        expect(await screen.findByTestId(`chat-schedule-${STRETCH.id}`)).toBeTruthy();
        expect(calls.some((c) => c.method === 'DELETE')).toBe(false);
    });
});
