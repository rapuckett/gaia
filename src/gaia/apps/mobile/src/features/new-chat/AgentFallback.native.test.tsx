// Copyright(C) 2026 Advanced Micro Devices, Inc. All rights reserved.
// SPDX-License-Identifier: MIT

import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { fireEvent, render, screen, waitFor } from '@testing-library/react-native';
import type { ReactNode } from 'react';
import { Platform } from 'react-native';
import { SafeAreaProvider } from 'react-native-safe-area-context';

import type { AgentProblem, AgentPrograms, StartScreen, SystemStatus } from '@/api/client.types';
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
    it('names Full-featured only when the agent has a problem and Full-featured is installed', () => {
        expect(fallbackAgent(MISSING, listing(true))).toBe('gaiapy');
        expect(fallbackAgent(MISSING, listing(false))).toBeNull();
        expect(fallbackAgent(MISSING, undefined)).toBeNull();
        expect(fallbackAgent(null, listing(true))).toBeNull();
    });
});

describeNative('the new chat when the chosen agent is not on the PC', () => {
    const open = (data: FakeClientData, text = '') => {
        const { client, wrap } = wrapper({ status: READY, start: { ...START, agent_problem: MISSING }, ...data });
        return render(<NewChatScreen onOpen={() => undefined} onChooseDocuments={() => undefined} initialText={text} />, { wrapper: wrap }).then(() => client);
    };

    it('shows a line, not the card, when Full-featured is installed', async () => {
        await open({ agentPrograms: listing(true) });
        expect(await screen.findByText(t('mobileApp.newChat.agentFallback', { available: t.bare('setup.agent.gaiapy'), chosen: t.bare('setup.agent.gaiacpp') }))).toBeTruthy();
        expect(screen.getByTestId('agent-fallback-change')).toBeTruthy();
        expect(screen.queryByTestId('agent-recovery')).toBeNull();
    });

    it('Change opens the agent sheet', async () => {
        await open({ agentPrograms: listing(true) });
        await fireEvent.press(await screen.findByTestId('agent-fallback-change'));
        expect(await screen.findByTestId('agent-menu-gaiapy')).toBeTruthy();
    });

    it('Send saves the available agent for the PC, then creates the chat', async () => {
        const client = await open({ agentPrograms: listing(true) }, 'Plan my week');
        await screen.findByTestId('agent-fallback');
        await fireEvent.press(screen.getByTestId('composer-send'));
        await waitFor(() => expect(client.created.length).toBe(1));
        expect(client.flagshipAgentSets).toEqual(['gaiapy']);
    });

    it('shows the card, and no line, when no agent can start', async () => {
        await open({ agentPrograms: listing(false) });
        expect(await screen.findByTestId('agent-recovery')).toBeTruthy();
        expect(screen.queryByTestId('agent-fallback')).toBeNull();
    });
});
