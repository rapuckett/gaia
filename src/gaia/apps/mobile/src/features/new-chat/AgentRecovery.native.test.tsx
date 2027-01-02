// Copyright(C) 2026 Advanced Micro Devices, Inc. All rights reserved.
// SPDX-License-Identifier: MIT

import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { fireEvent, render, screen, waitFor } from '@testing-library/react-native';
import type { ReactNode } from 'react';
import { Platform, ScrollView, StyleSheet } from 'react-native';
import { SafeAreaProvider } from 'react-native-safe-area-context';

import type { AgentProblem, AgentProgram, AgentPrograms, StartScreen, SystemStatus } from '@/api/client.types';
import { PC_ONLY_REFUSAL } from '@/api/constants';
import { GaiaApiError } from '@/api/errors';
import { createFakeClient, ONE_AGENT, withAgent, type FakeClientData } from '@/api/fake';
import { GaiaClientProvider } from '@/data';
import { translator } from '@/i18n/useT';
import { useConnectionStore } from '@/state/connection';
import { UIProvider, useTheme, type Theme } from '@/ui';

import { focusNode } from '@/features/setup/setupScroll';

import { AgentRecovery } from './AgentRecovery';
import { NewChatScreen } from './NewChatScreen';

jest.mock('@/features/nav/ScreenHeader', () => ({ ScreenHeader: () => null }));
jest.mock('@/features/setup/setupScroll', () => ({ ...jest.requireActual('@/features/setup/setupScroll'), focusNode: jest.fn() }));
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
const MISSING: AgentProblem = { code: 'gaiacpp_missing', detail: 'gaiacpp is chosen as the agent but it is not installed on this PC.' };
const INVALID: AgentProblem = { code: 'gaiacpp_invalid', detail: 'gaiacpp no longer matches its download.' };
const START: StartScreen = { cards: [], working_folder: { path: '/Users/Shared', name: 'Shared', gaia_folder: false, choosable: false } };
const PY: AgentProgram = { id: 'gaiapy', installed: true, size_bytes: null, can_download: false, unavailable_reason: null };
const CPP: AgentProgram = { id: 'gaiacpp', installed: false, size_bytes: 9_400_000, can_download: true, unavailable_reason: null };
const listing = (py: Partial<AgentProgram> = {}, cpp: Partial<AgentProgram> = {}): AgentPrograms => ({
    current: 'gaiacpp', programs: [{ ...PY, ...py }, { ...CPP, ...cpp }], download: { state: 'idle', bytes_done: 0, bytes_total: null, error: null },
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

describeNative('the new chat when the chosen agent cannot start', () => {
    it.each([
        [MISSING, t('newChat.agent.missing')],
        [INVALID, t('newChat.agent.invalid')],
    ] as const)('shows the card in place of "assistant unavailable" (%#)', async (problem, title) => {
        const { wrap } = wrapper({ status: READY, start: { ...START, skills_error: 'agent exited', agent_problem: problem }, agentPrograms: withAgent(ONE_AGENT, CPP) });
        await render(<NewChatScreen onOpen={() => undefined} onChooseDocuments={() => undefined} />, { wrapper: wrap });
        expect(await screen.findByText(title)).toBeTruthy();
        expect(screen.queryByText(t('newChat.assistantUnavailable'))).toBeNull();
    });

    it('scrolls the screen to the end when the card appears', async () => {
        const { wrap } = wrapper({ status: READY, start: { ...START, skills_error: 'agent exited', agent_problem: MISSING }, agentPrograms: listing({ installed: false }) });
        const scrollToEnd = jest.spyOn(ScrollView.prototype, 'scrollToEnd').mockImplementation(() => undefined);
        jest.spyOn(globalThis, 'requestAnimationFrame').mockImplementation((cb) => {
            cb(0);
            return 0;
        });
        await render(<NewChatScreen onOpen={() => undefined} onChooseDocuments={() => undefined} />, { wrapper: wrap });
        fireEvent(await screen.findByTestId('agent-recovery-slot'), 'layout', { nativeEvent: { layout: { x: 0, y: 900, width: 390, height: 300 } } });
        expect(scrollToEnd).toHaveBeenCalledWith({ animated: false });
        jest.restoreAllMocks();
    });

    it('shows the box read-only and dimmed with the reason, and a tap on it scrolls to the card and focuses its main button', async () => {
        const { client, wrap } = wrapper({ status: READY, start: { ...START, skills_error: 'agent exited', agent_problem: MISSING }, agentPrograms: listing({ installed: false }) });
        await render(<NewChatScreen onOpen={() => undefined} onChooseDocuments={() => undefined} initialText="Plan my week" />, { wrapper: wrap });
        await screen.findByTestId('agent-recovery');
        const field = screen.getByTestId('composer-input');
        expect(field.props.editable).toBe(false);
        expect(field.props.placeholder).toBe(t('mobileApp.composer.agentUnavailable'));
        expect(screen.getByTestId('composer-send').props['aria-disabled'] ?? screen.getByTestId('composer-send').props.accessibilityState?.disabled).toBeTruthy();
        const scrollToEnd = jest.spyOn(ScrollView.prototype, 'scrollToEnd').mockImplementation(() => undefined);
        jest.spyOn(globalThis, 'requestAnimationFrame').mockImplementation((cb) => {
            cb(0);
            return 0;
        });
        (focusNode as jest.Mock).mockClear();
        await fireEvent.press(screen.getByTestId('composer-disabled-tap'));
        expect(scrollToEnd).toHaveBeenCalledWith({ animated: false });
        expect(focusNode).toHaveBeenCalledTimes(1);
        expect((focusNode as jest.Mock).mock.calls[0]![0]).toBeTruthy();
        jest.restoreAllMocks();
        expect(client.created).toEqual([]);
        expect(client.sent).toEqual([]);
    });
});

describeNative('AgentRecovery attention', () => {
    const reanimated = jest.requireMock('react-native-reanimated') as { withSequence: (...args: unknown[]) => unknown };
    const original = reanimated.withSequence;
    afterEach(() => {
        reanimated.withSequence = original;
        jest.restoreAllMocks();
    });

    it('moves screen-reader focus to the main button and, under Reduce Motion, does not pulse the card', async () => {
        const { wrap } = wrapper({ agentPrograms: listing() });
        const pulse = jest.fn((value: unknown) => value);
        reanimated.withSequence = pulse;
        (focusNode as jest.Mock).mockClear();
        const view = await render(<AgentRecovery problem={MISSING} answeredAt={1} onRetry={jest.fn()} attention={0} />, { wrapper: wrap });
        expect(focusNode).not.toHaveBeenCalled();
        await view.rerender(<AgentRecovery problem={MISSING} answeredAt={1} onRetry={jest.fn()} attention={1} />);
        expect(focusNode).toHaveBeenCalledTimes(1);
        expect((focusNode as jest.Mock).mock.calls[0]![0]).toBeTruthy();
        expect(pulse).not.toHaveBeenCalled();
    });
});

describeNative('AgentRecovery', () => {
    afterEach(() => useConnectionStore.setState({ connection: null }));

    const mount = async (data: FakeClientData, onRetry = jest.fn()) => {
        const { client, wrap } = wrapper(data);
        await render(<AgentRecovery problem={MISSING} answeredAt={1} onRetry={onRetry} />, { wrapper: wrap });
        return client;
    };

    it('Use the Python agent with no Python agent on the PC saves nothing and says gaiacpp stays', async () => {
        const client = await mount({ agentPrograms: listing({ installed: false }) });
        await fireEvent.press(await screen.findByTestId('agent-recovery-use-python'));
        expect(await screen.findByText(/stays your agent/)).toBeTruthy();
        expect(client.flagshipAgentSets).toEqual([]);
    });

    it('Use the Python agent saves it and asks for the start screen again', async () => {
        const onRetry = jest.fn();
        const client = await mount({ agentPrograms: listing() }, onRetry);
        await fireEvent.press(await screen.findByTestId('agent-recovery-use-python'));
        await waitFor(() => expect(onRetry).toHaveBeenCalledTimes(1));
        expect(client.flagshipAgentSets).toEqual(['gaiapy']);
        expect(screen.getByText(t('newChat.agent.starting'))).toBeTruthy();
    });

    it('a gaiacpp this release cannot download says why and offers no Download', async () => {
        await mount({ agentPrograms: listing({}, { can_download: false, unavailable_code: 'no_release', unavailable_reason: 'No release.' }) });
        expect(await screen.findByText(/can't be downloaded here: this GAIA release doesn't include it/)).toBeTruthy();
        expect(screen.queryByTestId('agent-recovery-download')).toBeNull();
        expect(screen.getByTestId('agent-recovery-use-python')).toBeTruthy();
    });

    it('a reason the PC sends without a code gets our sentence, with its text underneath', async () => {
        await mount({ agentPrograms: listing({}, { can_download: false, unavailable_code: null, unavailable_reason: 'Not built for this platform.' }) });
        expect(await screen.findByText(/can't be downloaded here\.$/)).toBeTruthy();
        expect(screen.getByText('Not built for this platform.')).toBeTruthy();
    });

    it('with one agent the PC can download offers only Download again', async () => {
        const client = await mount({ agentPrograms: withAgent(ONE_AGENT, CPP) });
        await fireEvent.press(await screen.findByTestId('agent-recovery-download'));
        expect(client.agentDownloadStarts).toBe(1);
        expect(screen.queryByTestId('agent-recovery-use-python')).toBeNull();
    });

    it.each([
        ['one agent it cannot download', withAgent(ONE_AGENT, { ...CPP, can_download: false, unavailable_code: 'no_release' }), 2],
        ['an agent that is on the PC', ONE_AGENT, 2],
        ['a list that failed', new GaiaApiError(500, 'unreadable'), 2],
    ])('with %s offers Try again, which reads the list and asks again', async (_name, agentPrograms, reads) => {
        const onRetry = jest.fn();
        const client = await mount({ agentPrograms }, onRetry);
        const button = await screen.findByTestId('agent-recovery-try-again');
        const listed = jest.spyOn(client, 'getAgentPrograms');
        await fireEvent.press(button);
        expect(onRetry).toHaveBeenCalledTimes(1);
        await waitFor(() => expect(listed.mock.calls.length + 1).toBe(reads));
        expect(screen.queryByTestId('agent-recovery-use-python')).toBeNull();
        expect(client.flagshipAgentSets).toEqual([]);
    });

    it.each([
        ['missing', MISSING, CPP, 'agent-recovery-download', 'warning'],
        ['missing with no download for it', MISSING, { ...CPP, can_download: false, unavailable_code: 'unreachable' }, 'agent-recovery-try-again', 'warning'],
        ['failing its check, with an update on offer', INVALID, { ...CPP, installed: true, update_available: true }, 'agent-recovery-download', 'danger'],
        ['there but not starting', INVALID, { ...CPP, installed: true, update_available: false }, 'agent-recovery-download', 'danger'],
    ] as const)('an agent %s has the right color, in its own box and inside another', async (_name, problem, cpp, button, tone) => {
        for (const nested of [false, true]) {
            let colors!: Theme['colors'];
            const Probe = () => {
                colors = useTheme().colors;
                return null;
            };
            const { wrap } = wrapper({ agentPrograms: withAgent(ONE_AGENT, cpp as Partial<AgentProgram>) });
            const { unmount } = await render(<><Probe /><AgentRecovery problem={problem} answeredAt={0} onRetry={() => undefined} nested={nested} /></>, { wrapper: wrap });
            await screen.findByTestId(button);
            const title = screen.getByText(t(problem === MISSING ? 'newChat.agent.missing' : 'newChat.agent.invalid'));
            expect(StyleSheet.flatten(title.props.style).color).toBe(tone === 'warning' ? colors.accentYellow : colors.danger);
            if (nested) expect(screen.queryByTestId('agent-recovery-tint')).toBeNull();
            else expect(StyleSheet.flatten(screen.getByTestId('agent-recovery-tint').props.style).backgroundColor).toBe(tone === 'warning' ? colors.accentYellowDim : colors.dangerDim);
            await unmount();
        }
    });

    it('with one agent names it with its article, on the button and in a refusal', async () => {
        await mount({
            agentPrograms: withAgent(ONE_AGENT, CPP),
            agentDownloadStart: new GaiaApiError(409, 'installed', undefined, undefined, { reason: 'gaiacpp_already_installed' }),
        });
        const button = await screen.findByTestId('agent-recovery-download');
        expect(button).toHaveTextContent('Download the GAIA agent again');
        expect(button.props.accessibilityLabel).toBe('Download the GAIA agent again');
        await fireEvent.press(button);
        expect(await screen.findByText(/^\W*The GAIA agent\W* is already installed on your PC\.$/)).toBeTruthy();
        expect(screen.getByText(/^\W*The GAIA agent\W* didn't download\.$/)).toBeTruthy();
    });

    it('with one agent installed at the PC meanwhile, a refused download still leaves Try again beside Retry', async () => {
        const onRetry = jest.fn();
        const client = await mount({
            agentPrograms: withAgent(ONE_AGENT, CPP),
            agentDownloadStart: new GaiaApiError(409, 'installed', undefined, undefined, { reason: 'gaiacpp_already_installed' }),
        }, onRetry);
        await fireEvent.press(await screen.findByTestId('agent-recovery-download'));
        const again = await screen.findByTestId('agent-recovery-try-again');
        expect(screen.getByTestId('agent-download-retry')).toHaveTextContent('Download the GAIA agent again');
        const listed = jest.spyOn(client, 'getAgentPrograms');
        await fireEvent.press(again);
        expect(onRetry).toHaveBeenCalledTimes(1);
        await waitFor(() => expect(listed).toHaveBeenCalledTimes(1));
    });

    it('on a paired phone the PC refuses, says it is done on the PC and offers only Check again', async () => {
        useConnectionStore.setState({ connection: { baseUrl: 'https://pc.local:4443', pcId: 'pc-1', pinned: true } });
        const onRetry = jest.fn();
        const client = await mount({ agentPrograms: new GaiaApiError(403, PC_ONLY_REFUSAL) }, onRetry);
        const reads = jest.spyOn(client, 'getAgentPrograms');
        expect(await screen.findByTestId('agent-recovery-pc-only')).toBeTruthy();
        expect(screen.queryByTestId('agent-recovery-download')).toBeNull();
        expect(screen.queryByTestId('agent-recovery-use-python')).toBeNull();
        await fireEvent.press(screen.getByTestId('agent-recovery-check-again'));
        expect(onRetry).toHaveBeenCalledTimes(1);
        expect(reads).not.toHaveBeenCalled();
    });
});
