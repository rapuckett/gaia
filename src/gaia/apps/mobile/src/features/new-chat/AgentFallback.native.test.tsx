// Copyright(C) 2026 Advanced Micro Devices, Inc. All rights reserved.
// SPDX-License-Identifier: MIT

import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { fireEvent, render, screen, waitFor } from '@testing-library/react-native';
import type { ReactNode } from 'react';
import { Platform } from 'react-native';
import { SafeAreaProvider } from 'react-native-safe-area-context';

import type { AgentProblem, AgentPrograms, StartScreen, SystemStatus } from '@/api/client.types';
import { GaiaApiError } from '@/api/errors';
import { createFakeClient, type FakeClientData } from '@/api/fake';
import { GaiaClientProvider } from '@/data';
import { translator } from '@/i18n/useT';
import { UIProvider } from '@/ui';

import { fallbackAgent } from './agentFallback';
import { NewChatScreen } from './NewChatScreen';

jest.mock('@/features/nav/ScreenHeader', () => ({ ScreenHeader: () => null }));
jest.mock('expo-font', () => ({ useFonts: () => [true, null] }));
jest.mock('expo-constants', () => ({ __esModule: true, default: { expoConfig: { version: 'test' } } }));
jest.mock('expo-router', () => ({
    useIsFocused: () => true,
    useRouter: () => ({ push: jest.fn(), replace: jest.fn(), back: jest.fn(), canGoBack: () => false }),
    usePathname: () => '/',
}));

const describeNative = Platform.OS === 'web' ? describe.skip : describe;
const t = translator('en');

const READY = { lemonade_running: true, context_size_sufficient: true, init_state: 'ready', model_loaded: 'Gemma-4-E4B-it-GGUF' } as unknown as SystemStatus;
const MISSING: AgentProblem = { code: 'gaiacpp_missing', detail: 'gaiacpp is not installed on this PC.' };
const START: StartScreen = { cards: [], working_folder: { path: '/Users/Shared', name: 'Shared', gaia_folder: false, choosable: false } };
const listing = (pyInstalled: boolean): AgentPrograms => ({
    current: 'gaiacpp',
    programs: [
        { id: 'gaiapy', installed: pyInstalled, size_bytes: null, can_download: false, unavailable_reason: null },
        { id: 'gaiacpp', installed: false, size_bytes: 9_400_000, can_download: true, unavailable_reason: null },
    ],
    download: { state: 'idle', bytes_done: 0, bytes_total: null, error: null },
});

function wrapper(data: FakeClientData) {
    const client = createFakeClient(data);
    const queryClient = new QueryClient({ defaultOptions: { queries: { retry: false } } });
    const wrap = ({ children }: { children: ReactNode }) => (
        <SafeAreaProvider initialMetrics={{ frame: { x: 0, y: 0, width: 390, height: 800 }, insets: { top: 0, left: 0, right: 0, bottom: 0 } }}>
            <QueryClientProvider client={queryClient}>
                <GaiaClientProvider client={client}>
                    <UIProvider>{children}</UIProvider>
                </GaiaClientProvider>
            </QueryClientProvider>
        </SafeAreaProvider>
    );
    return { client, wrap };
}

describe('fallbackAgent', () => {
    it('names Full\u2011featured only when the agent has a problem and Full\u2011featured is installed', () => {
        expect(fallbackAgent(MISSING, listing(true))).toBe('gaiapy');
        expect(fallbackAgent(MISSING, listing(false))).toBeNull();
        expect(fallbackAgent(MISSING, undefined)).toBeNull();
        expect(fallbackAgent(null, listing(true))).toBeNull();
    });
});

describeNative('the new chat when the chosen agent is not on the PC', () => {
    const open = async (data: FakeClientData, text = '', refuse = false) => {
        const { client: fake, wrap } = wrapper({ status: READY, start: { ...START, agent_problem: MISSING }, ...data });
        const client = refuse ? Object.assign(fake, { updateSettings: () => Promise.reject(new GaiaApiError(409, 'A chat is answering.')) }) : fake;
        const queryClient = new QueryClient({ defaultOptions: { queries: { retry: false } } });
        await render(
            <SafeAreaProvider initialMetrics={{ frame: { x: 0, y: 0, width: 390, height: 800 }, insets: { top: 0, left: 0, right: 0, bottom: 0 } }}>
                <QueryClientProvider client={queryClient}>
                    <GaiaClientProvider client={client}>
                        <UIProvider>
                            <NewChatScreen onOpen={() => undefined} onChooseDocuments={() => undefined} initialText={text} />
                        </UIProvider>
                    </GaiaClientProvider>
                </QueryClientProvider>
            </SafeAreaProvider>,
        );
        void wrap;
        return client;
    };

    it('shows the line with Use Full\u2011featured, not the card, when Full\u2011featured is installed', async () => {
        await open({ agentPrograms: listing(true) });
        expect(await screen.findByText(/Fast and light isn't on your PC\. Use Full\u2011featured instead\? This changes the agent for all chats/)).toBeTruthy();
        expect(screen.getByTestId('agent-fallback-use')).toBeTruthy();
        expect(screen.queryByTestId('agent-recovery')).toBeNull();
    });

    it('Send before the tap sends and saves nothing, keeps the text and says to choose an agent', async () => {
        const client = await open({ agentPrograms: listing(true) }, 'Plan my week');
        await screen.findByTestId('agent-fallback');
        expect(screen.getByPlaceholderText(t.bare('mobileApp.newChat.agentFallback.placeholder'))).toBeTruthy();
        await fireEvent.press(screen.getByTestId('composer-send'));
        expect(client.created).toEqual([]);
        expect(client.flagshipAgentSets).toEqual([]);
        expect(screen.getByDisplayValue('Plan my week')).toBeTruthy();
    });

    it('the tap saves Full\u2011featured, confirms, and then Send works', async () => {
        const client = await open({ agentPrograms: listing(true) }, 'Plan my week');
        await fireEvent.press(await screen.findByTestId('agent-fallback-use'));
        await waitFor(() => expect(client.flagshipAgentSets).toEqual(['gaiapy']));
        expect(await screen.findByText(t('mobileApp.newChat.agentFallback.done', { available: t.bare('setup.agent.gaiapy') }))).toBeTruthy();
        await fireEvent.press(screen.getByTestId('composer-send'));
        await waitFor(() => expect(client.created.length).toBe(1));
    });

    it('a refused save shows the reason with Try again and keeps the text', async () => {
        const client = await open({ agentPrograms: listing(true) }, 'Plan my week', true);
        await fireEvent.press(await screen.findByTestId('agent-fallback-use'));
        expect(await screen.findByTestId('agent-fallback-error')).toBeTruthy();
        expect(screen.getByText(t('newChat.tryAgain'))).toBeTruthy();
        expect(screen.getByDisplayValue('Plan my week')).toBeTruthy();
        expect(client.created).toEqual([]);
    });

    it('shows the card, and no line, when no agent can start', async () => {
        await open({ agentPrograms: listing(false) });
        expect(await screen.findByTestId('agent-recovery')).toBeTruthy();
        expect(screen.queryByTestId('agent-fallback')).toBeNull();
    });
});
