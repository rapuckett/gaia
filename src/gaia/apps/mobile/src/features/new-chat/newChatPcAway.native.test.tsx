// Copyright(C) 2026 Advanced Micro Devices, Inc. All rights reserved.
// SPDX-License-Identifier: MIT

import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { act, fireEvent, render, screen } from '@testing-library/react-native';
import { Platform, StyleSheet } from 'react-native';
import { SafeAreaProvider } from 'react-native-safe-area-context';

import type { GaiaClient, StartScreen, SystemStatus } from '@/api/client.types';
import { GaiaApiError, GaiaNetworkError } from '@/api/errors';
import { createFakeClient } from '@/api/fake';
import { GaiaClientProvider } from '@/data';
import { askAgainUnanswered } from '@/data/askAgain';
import { translator } from '@/i18n/useT';
import { usePcReachStore, type PcReach } from '@/state/pcReach';
import { useStartupHoldStore } from '@/state/startupHold';
import { ThemeProvider } from '@/ui';

import { NewChatScreen } from './NewChatScreen';
import { useNewChatRoomStore } from './newChatRoom';
import { warmUpProgress } from './warmUp';

jest.mock('@/features/nav/ScreenHeader', () => ({ ScreenHeader: () => null }));
jest.mock('@/ui/controls/DotGrid', () => ({ DotGrid: () => null }));

const describeNative = Platform.OS === 'web' ? describe.skip : describe;
const t = translator('en');
const DIDNT_START = t('newChat.assistantUnavailable');
const refused = () => Promise.reject(new GaiaNetworkError('http://pc', new Error('refused')));

async function mount(reach: PcReach, over: Partial<GaiaClient> = {}) {
    usePcReachStore.setState({ reach });
    const client = Object.assign(createFakeClient(), over);
    const queryClient = new QueryClient({ defaultOptions: { queries: { retry: false } } });
    await render(
        <QueryClientProvider client={queryClient}>
            <GaiaClientProvider client={client}>
                <SafeAreaProvider initialMetrics={{ frame: { x: 0, y: 0, width: 390, height: 800 }, insets: { top: 0, left: 0, right: 0, bottom: 0 } }}>
                    <ThemeProvider>
                        <NewChatScreen onOpen={jest.fn()} onChooseDocuments={jest.fn()} />
                    </ThemeProvider>
                </SafeAreaProvider>
            </GaiaClientProvider>
        </QueryClientProvider>,
    );
    return { client, queryClient };
}
const settle = () => act(async () => void (await new Promise((resolve) => setTimeout(resolve, 50))));

describeNative('a new chat while the PC is away', () => {
    afterEach(() => usePcReachStore.setState({ reach: 'answered' }));

    it.each(['unknown', 'unreachable'] as const)('blames nothing on GAIA and offers what needs no PC from the first frame when the PC is %s', async (reach) => {
        await mount(reach, { getStartScreen: refused, getMemorySettings: refused });
        expect(screen.getByTestId('try-chips')).toBeTruthy();
        await settle();
        expect(screen.queryByText(DIDNT_START)).toBeNull();
        expect(screen.queryByTestId('folder-add')).toBeNull();
        expect(screen.getByTestId('try-chips')).toBeTruthy();
    });

    it('takes the card away on a later drop', async () => {
        await mount('answered', { getStartScreen: () => Promise.reject(new GaiaApiError(500, 'no agent')) });
        await settle();
        expect(screen.getByText(DIDNT_START)).toBeTruthy();
        await act(async () => usePcReachStore.setState({ reach: 'unreachable' }));
        expect(screen.queryByText(DIDNT_START)).toBeNull();
    });

    it('brings in what the PC adds together once it is back, after the examples have faded, never over them', async () => {
        let up = false;
        const cards = [{ skill: 'summarize', title: 'Summarize something', prompt: 'Summarize this', needs_input: true }];
        const start = { cards, skills_error: null, agent_problem: null, working_folder: { path: '/home/me/work', choosable: true } } as unknown as StartScreen;
        jest.useFakeTimers();
        const pass = (ms: number) => act(async () => void (await jest.advanceTimersByTimeAsync(ms)));
        try {
            const { queryClient } = await mount('unreachable', { getStartScreen: () => (up ? Promise.resolve(start) : refused()) });
            await pass(50);
            const parts = () => [screen.queryByTestId('try-task-summarize') && 'task', (screen.queryByTestId('folder-add') || screen.queryByTestId('folder-chip')) && 'folder'].filter(Boolean).join('+');
            expect(screen.getByTestId('try-chips')).toBeTruthy();
            expect(parts()).toBe('');
            up = true;
            await act(async () => {
                usePcReachStore.setState({ reach: 'answered' });
                void askAgainUnanswered(queryClient);
            });
            // The PC's answers are in long before this; the fade is 120 ms.
            const seen: string[] = [];
            for (let spent = 0; spent < 400; spent += 20) {
                await pass(20);
                if (seen.at(-1) !== parts()) seen.push(parts());
                if (spent < 80) expect(parts()).toBe('');
            }
            expect(seen).toEqual(['', 'task+folder']);
            await screen.unmount();
        } finally {
            jest.useRealTimers();
        }
    });

    it('keeps some space for them on a phone that has never measured it', async () => {
        useNewChatRoomStore.setState({ room: null });
        await mount('unknown');
        expect(StyleSheet.flatten(screen.getByTestId('new-chat-rest').props.style)).toMatchObject({ paddingBottom: 80 });
    });

    const layout = (height: number) => ({ nativeEvent: { layout: { x: 0, y: 0, width: 350, height } } });
    const rest = () => StyleSheet.flatten(screen.getByTestId('new-chat-rest').props.style) as { minHeight?: number } | undefined;

    it('keeps the space under the greeting from the first frame once it has been complete, so the greeting stays put', async () => {
        const start = { cards: [], skills_error: null, agent_problem: null } as unknown as StartScreen;
        await mount('answered', { getStartScreen: () => Promise.resolve(start) });
        await settle();
        await fireEvent(screen.getByTestId('new-chat-rest-content'), 'layout', layout(212));
        await screen.unmount();
        await mount('unknown', { getStartScreen: refused });
        expect(rest()?.minHeight).toBe(212);
        // Less than the whole is not what to keep.
        await fireEvent(screen.getByTestId('new-chat-rest-content'), 'layout', layout(80));
        expect(rest()?.minHeight).toBe(212);
    });

    it('holds the startup screen while a PC that answered has parts to add, and not for one that has not', async () => {
        useStartupHoldStore.setState({ held: false });
        await mount('unknown', { getStartScreen: () => new Promise<StartScreen>(() => undefined) });
        expect(useStartupHoldStore.getState().held).toBe(false);
        await act(async () => usePcReachStore.setState({ reach: 'answered' }));
        expect(useStartupHoldStore.getState().held).toBe(true);
        await screen.unmount();
        await act(async () => void (await new Promise((resolve) => setTimeout(resolve, 250))));
        expect(useStartupHoldStore.getState().held).toBe(false);
    });

    it('keeps the startup screen for a new chat that follows one just left', async () => {
        useStartupHoldStore.setState({ held: false });
        const pending = { getStartScreen: () => new Promise<StartScreen>(() => undefined) };
        const held = () => useStartupHoldStore.getState().held;
        jest.useFakeTimers();
        const pass = (ms: number) => act(async () => void (await jest.advanceTimersByTimeAsync(ms)));
        try {
            await mount('answered', pending);
            await screen.unmount();
            await mount('answered', pending);
            // Longer than the fade the first one waited for, shorter than a start screen may take.
            await pass(1_000);
            expect(held()).toBe(true);
            await screen.unmount();
            await pass(1_000);
            expect(held()).toBe(false);
        } finally {
            jest.useRealTimers();
        }
    });

    it('counts the warm-up seconds between two reads of the status', () => {
        const status = { state: 'warming', elapsed_seconds: 0.4 } as const;
        expect(warmUpProgress(status)?.seconds).toBe(0);
        expect(warmUpProgress(status, 3_000)?.seconds).toBe(3);
    });

    it('shows them counting', async () => {
        const status = { init_state: 'ready', lemonade_running: true, warm_up: { state: 'warming', elapsed_seconds: 0 } } as unknown as SystemStatus;
        const once = jest.fn().mockResolvedValueOnce(status).mockReturnValue(new Promise(() => undefined));
        await mount('answered', { getSystemStatus: once });
        expect(await screen.findByText(t('newChat.warmup.ready', { s: 1 }), {}, { timeout: 3_000 })).toBeTruthy();
        expect(await screen.findByText(t('newChat.warmup.ready', { s: 2 }), {}, { timeout: 3_000 })).toBeTruthy();
    });
});
