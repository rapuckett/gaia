// Copyright(C) 2026 Advanced Micro Devices, Inc. All rights reserved.
// SPDX-License-Identifier: MIT

import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { fireEvent, render, screen, waitFor } from '@testing-library/react-native';
import { Platform } from 'react-native';

import type { AgentProblem, Message, StartScreen } from '@/api/client.types';
import { PC_ONLY_REFUSAL } from '@/api/constants';
import { GaiaApiError } from '@/api/errors';
import { createFakeClient, ONE_AGENT, TWO_AGENTS, withAgent, type FakeClientData } from '@/api/fake';
import { GaiaClientProvider } from '@/data';
import { translator } from '@/i18n/useT';
import { ThemeProvider } from '@/ui';

import { MessageActionsContext } from './messages/MessageActionsContext';
import { SavedReplyErrors } from './ReplyErrors';

jest.mock('expo-constants', () => ({ __esModule: true, default: { expoConfig: { version: 'test' } } }));
jest.mock('react-native-safe-area-context', () => ({ useSafeAreaInsets: () => ({ top: 0, bottom: 0, left: 0, right: 0 }) }));

const describeNative = Platform.OS === 'web' ? describe.skip : describe;
const t = translator('en');
const MISSING: AgentProblem = { code: 'gaiacpp_missing', detail: 'gaiacpp is chosen as the agent but it is not installed on this PC.' };
const START: StartScreen = { cards: [], working_folder: { path: '/Users/Shared', name: 'Shared', gaia_folder: false, choosable: false } };
const LISTING = withAgent(TWO_AGENTS, { installed: false, size_bytes: 9_400_000, can_download: true });
const failed = (over: Partial<Message> = {}): Message => ({
    id: 7, session_id: 's', role: 'assistant', content: 'Error: the agent did not start', created_at: '2026-11-24T10:00:00Z', rag_sources: null, failed: true, ...over,
});

async function show(message: Message, data: Partial<FakeClientData>, { latest = true, busy = false } = {}) {
    return showWith(message, createFakeClient({ start: START, agentPrograms: LISTING, ...data }), { latest, busy });
}

async function showWith(message: Message, client: ReturnType<typeof createFakeClient>, { latest = true, busy = false } = {}) {
    const retry = jest.fn(() => Promise.resolve(true));
    await render(
        <QueryClientProvider client={new QueryClient({ defaultOptions: { queries: { retry: false } } })}>
            <GaiaClientProvider client={client}>
                <ThemeProvider>
                    <MessageActionsContext.Provider value={{ send: () => true, retry, busy }}>
                        <SavedReplyErrors message={message} latest={latest} />
                    </MessageActionsContext.Provider>
                </ThemeProvider>
            </GaiaClientProvider>
        </QueryClientProvider>,
    );
    return { client, retry };
}

describeNative('the agent recovery under a failed reply', () => {
    it('shows when the chosen agent cannot start', async () => {
        await show(failed(), { start: { ...START, agent_problem: MISSING } });
        expect(await screen.findByTestId('agent-recovery')).toBeTruthy();
    });

    it('shows nothing when the agent is not the reason', async () => {
        await show(failed(), {});
        await screen.findByTestId('try-again');
        expect(screen.queryByTestId('agent-recovery')).toBeNull();
    });

    it('is only under the newest failed reply', async () => {
        await show(failed(), { start: { ...START, agent_problem: MISSING } }, { latest: false });
        expect(screen.queryByTestId('agent-recovery')).toBeNull();
    });

    it('stays away while the model server is the cause', async () => {
        await show(failed({ failure: 'model_server_down' }), { start: { ...START, agent_problem: MISSING } });
        expect(screen.queryByTestId('agent-recovery')).toBeNull();
    });

    it('Use the Python agent saves gaiapy, then tries the failed reply again', async () => {
        const { client, retry } = await show(failed(), { start: { ...START, agent_problem: MISSING } });
        await fireEvent.press(await screen.findByTestId('agent-recovery-use-python'));
        await waitFor(() => expect(retry).toHaveBeenCalledWith(7));
        expect(client.flagshipAgentSets).toEqual(['gaiapy']);
    });

    it('on a PC with one agent offers Download again in place of the reply\'s own Try again, and no other agent', async () => {
        await show(failed(), { start: { ...START, agent_problem: MISSING }, agentPrograms: withAgent(ONE_AGENT, { installed: false, can_download: true }) });
        expect(await screen.findByTestId('agent-recovery-download')).toBeTruthy();
        await waitFor(() => expect(screen.queryByTestId('try-again')).toBeNull());
        expect(screen.queryByTestId('agent-recovery-use-python')).toBeNull();
        expect(screen.queryByTestId('agent-recovery-try-again')).toBeNull();
    });

    it('on a PC with one agent that cannot be downloaded offers one Try again, which asks the failed reply again', async () => {
        const { retry, client } = await show(failed(), {
            start: { ...START, agent_problem: MISSING },
            agentPrograms: withAgent(ONE_AGENT, { installed: false, unavailable_code: 'unreachable', unavailable_reason: 'Offline.' }),
        });
        const again = await screen.findByTestId('agent-recovery-try-again');
        await waitFor(() => expect(screen.queryByTestId('try-again')).toBeNull());
        await fireEvent.press(again);
        await waitFor(() => expect(retry).toHaveBeenCalledWith(7));
        expect(client.flagshipAgentSets).toEqual([]);
    });

    it('a reply the agent itself stopped on offers Full-featured on an older PC only', async () => {
        const stopped = failed({ failure: 'agent_failed', agentProgram: 'gaiacpp' });
        await show(stopped, { agentPrograms: TWO_AGENTS });
        expect(await screen.findByTestId('native-failed-use-python')).toBeTruthy();
        await screen.unmount();
        await show(stopped, { agentPrograms: ONE_AGENT });
        await new Promise((r) => setTimeout(r, 50));
        expect(screen.queryByTestId('native-failed-use-python')).toBeNull();
        expect(screen.getByTestId('try-again')).toBeTruthy();
    });

    const order = () => {
        const tree = JSON.stringify(screen.toJSON());
        return (id: string) => tree.indexOf(`"testID":"${id}"`);
    };

    it('takes the place of the generic words, above the reply\'s log buttons', async () => {
        await show(failed({ content: 'Error: the agent did not start. Log: /Users/a/.gaia/agents/gaia/logs' }), { start: { ...START, agent_problem: MISSING } });
        await screen.findByTestId('agent-recovery');
        const at = order();
        expect(at('agent-recovery')).toBeGreaterThan(at('error-banner'));
        expect(at('agent-log')).toBeGreaterThan(at('agent-recovery'));
    });

    it('leaves a failure with its own cause as it is, with the card after its buttons', async () => {
        await show(failed({ content: 'Error: request exceeds the available context size.' }), { start: { ...START, agent_problem: MISSING } });
        await screen.findByTestId('agent-recovery');
        expect(screen.getByTestId('failed-lead')).toBeTruthy();
        expect(screen.getByTestId('try-again')).toBeTruthy();
        const at = order();
        expect(at('agent-recovery')).toBeGreaterThan(at('try-again'));
    });

    it('leaves the failed reply as it is while the PC has not said which agents it has', async () => {
        const client = createFakeClient({ start: { ...START, agent_problem: MISSING } });
        client.getAgentPrograms = () => new Promise(() => undefined);
        await showWith(failed(), client);
        await new Promise((r) => setTimeout(r, 50));
        expect(screen.queryByTestId('agent-recovery')).toBeNull();
        expect(screen.getByTestId('failed-lead')).toBeTruthy();
        expect(screen.getByTestId('try-again')).toBeTruthy();
    });
});

const DOWNLOADABLE = { installed: false, can_download: true } as const;
const UNREACHABLE = { installed: false, unavailable_code: 'unreachable', unavailable_reason: 'Offline.' } as const;
const WAYS = ['try-again', 'agent-recovery-download', 'agent-recovery-use-python', 'agent-recovery-try-again', 'agent-recovery-check-again', 'agent-download-retry'];
const count = (id: string) => screen.queryAllByTestId(id).length;
const REPORTED = 'the agent did not start';

function expectOneExplanation() {
    expect(count('agent-recovery')).toBe(1);
    expect(count('failed-lead')).toBe(0);
    expect(screen.queryByText(t('failedTurn.unknown.body'))).toBeNull();
    expect(screen.queryAllByRole('button', { name: t('newChat.details') })).toHaveLength(1);
    expect(WAYS.reduce((n, id) => n + count(id), 0)).toBeGreaterThan(0);
    expect(count('try-again')).toBe(0);
    expect(count('agent-recovery-try-again')).toBeLessThanOrEqual(1);
}

async function expectReportedInDetails() {
    await fireEvent.press(screen.getByTestId('agent-recovery-details'));
    const text = screen.getByTestId('agent-recovery-details-text');
    expect(text).toHaveTextContent(REPORTED, { exact: false });
    expect(text).toHaveTextContent('not installed', { exact: false });
}

describeNative('one explanation under a failed reply', () => {
    it.each([
        ['missing and downloadable', ONE_AGENT, DOWNLOADABLE, ['agent-recovery-download']],
        ['missing and not downloadable', ONE_AGENT, UNREACHABLE, ['agent-recovery-try-again']],
        ['on an older PC, downloadable', TWO_AGENTS, DOWNLOADABLE, ['agent-recovery-download', 'agent-recovery-use-python']],
        ['on an older PC, not downloadable', TWO_AGENTS, UNREACHABLE, ['agent-recovery-use-python', 'agent-recovery-try-again']],
    ] as const)('%s', async (_name, lineup, program, ways) => {
        await show(failed(), { start: { ...START, agent_problem: MISSING }, agentPrograms: withAgent(lineup, program) });
        await screen.findByTestId('agent-recovery');
        await waitFor(expectOneExplanation);
        for (const id of ways) expect(count(id)).toBe(1);
        expect(count('agent-recovery-download')).toBe(ways.includes('agent-recovery-download' as never) ? 1 : 0);
        await expectReportedInDetails();
    });

    it('failing its check', async () => {
        const invalid: AgentProblem = { code: 'gaiacpp_invalid', detail: 'gaiacpp is not installed as published: its check failed.' };
        await show(failed(), { start: { ...START, agent_problem: invalid }, agentPrograms: withAgent(ONE_AGENT, DOWNLOADABLE) });
        await screen.findByTestId('agent-recovery');
        await waitFor(expectOneExplanation);
        expect(screen.getByText(/failed its check/)).toBeTruthy();
    });

    it.each([
        ['kept to the PC', new GaiaApiError(403, PC_ONLY_REFUSAL), 'agent-recovery-check-again'],
        ['turned down', new GaiaApiError(500, 'disk is read-only'), 'agent-recovery-try-again'],
    ])('with the download %s', async (_name, agentDownloadStart, way) => {
        await show(failed(), { start: { ...START, agent_problem: MISSING }, agentPrograms: withAgent(ONE_AGENT, DOWNLOADABLE), agentDownloadStart });
        await fireEvent.press(await screen.findByTestId('agent-recovery-download'));
        expect(await screen.findByTestId(way)).toBeTruthy();
        expectOneExplanation();
        await expectReportedInDetails();
    });

    it.each([
        ['failed', new GaiaApiError(500, 'unreadable'), 'agent-recovery-try-again'],
        ['refused', new GaiaApiError(403, PC_ONLY_REFUSAL), 'agent-recovery-check-again'],
    ])('with the listing %s', async (_name, agentPrograms, way) => {
        const { retry } = await show(failed(), { start: { ...START, agent_problem: MISSING }, agentPrograms });
        await screen.findByTestId('agent-recovery');
        await waitFor(expectOneExplanation);
        await fireEvent.press(screen.getByTestId(way));
        await waitFor(() => expect(retry).toHaveBeenCalledWith(7));
    });

    it('without a card keeps the failed reply as it was', async () => {
        await show(failed(), {});
        await screen.findByTestId('try-again');
        expect(count('agent-recovery')).toBe(0);
        expect(count('failed-lead')).toBe(1);
        expect(screen.queryAllByRole('button', { name: t('failedTurn.details') })).toHaveLength(1);
    });
});
