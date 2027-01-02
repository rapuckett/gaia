// Copyright(C) 2026 Advanced Micro Devices, Inc. All rights reserved.
// SPDX-License-Identifier: MIT

import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { act, fireEvent, render, screen, waitFor } from '@testing-library/react-native';
import type { ReactNode } from 'react';
import { Platform } from 'react-native';
import { SafeAreaProvider } from 'react-native-safe-area-context';

import type { AgentDownload, AgentProgram, AgentPrograms } from '@/api/client.types';
import { AGENT_DOWNLOAD_POLL_MS, PC_ONLY_REFUSAL } from '@/api/constants';
import { GaiaApiError } from '@/api/errors';
import { createFakeClient, ONE_AGENT, withAgent, type FakeClientData } from '@/api/fake';
import { GaiaClientProvider } from '@/data';
import { translator } from '@/i18n/useT';
import { ThemeProvider } from '@/ui';

import { AgentChoice } from './AgentChoice';
import { blockedLine } from './agentText';

const describeNative = Platform.OS === 'web' ? describe.skip : describe;
const t = translator('en');

const PY: AgentProgram = { id: 'gaiapy', installed: true, size_bytes: null, can_download: false, unavailable_reason: null };
const CPP: AgentProgram = { id: 'gaiacpp', installed: false, size_bytes: 9_400_000, can_download: true, unavailable_reason: null };
const IDLE: AgentDownload = { state: 'idle', bytes_done: 0, bytes_total: null, error: null };
const listing = (cpp: Partial<AgentProgram> = {}, extra: Partial<AgentPrograms> = {}): AgentPrograms => ({
    current: 'gaiapy', programs: [PY, { ...CPP, ...cpp }], download: IDLE, ...extra,
});
const running = (bytes_done: number, state: AgentDownload['state'] = 'downloading'): AgentDownload => ({ state, bytes_done, bytes_total: 100, error: null });

async function mount(data: FakeClientData) {
    const client = createFakeClient(data);
    const queryClient = new QueryClient({ defaultOptions: { queries: { retry: false } } });
    const wrap = ({ children }: { children: ReactNode }) => (
        <QueryClientProvider client={queryClient}>
            <GaiaClientProvider client={client}>
                <SafeAreaProvider initialMetrics={{ frame: { x: 0, y: 0, width: 390, height: 800 }, insets: { top: 0, left: 0, right: 0, bottom: 0 } }}>
                    <ThemeProvider>{children}</ThemeProvider>
                </SafeAreaProvider>
            </GaiaClientProvider>
        </QueryClientProvider>
    );
    await render(<AgentChoice inSettings />, { wrapper: wrap });
    return client;
}

const tick = () => act(async () => void (await jest.advanceTimersByTimeAsync(AGENT_DOWNLOAD_POLL_MS)));

describe('why gaiacpp is blocked', () => {
    it.each([
        ['no_release', null, /this GAIA release doesn't include it/, undefined],
        ['unreachable', 'GAIA could not reach the download server.', /GAIA couldn't get its details from the download server/, undefined],
        ['unverifiable', 'Checksum list unsigned.', /can't be verified, so GAIA won't install it/, undefined],
        [null, 'No gaiacpp build for linux-riscv64.', /isn't installed on (this|your) PC, so it can't be picked/, 'No gaiacpp build for linux-riscv64.'],
        [null, null, /isn't installed on (this|your) PC, so it can't be picked/, undefined],
    ] as const)('code %s, reason %s', (code, reason, text, detail) => {
        const line = blockedLine({ ...CPP, can_download: false, unavailable_code: code, unavailable_reason: reason }, t);
        expect(line.text).toMatch(text);
        expect(line.detail).toBe(detail);
    });
});

describeNative('AgentChoice in Settings', () => {
    afterEach(() => jest.useRealTimers());

    it('switches to gaiacpp once a download started here finishes', async () => {
        jest.useFakeTimers();
        const client = await mount({ agentPrograms: listing(), agentDownloads: [running(50), running(100, 'done')] });
        await fireEvent.press(await screen.findByTestId('agent-choice-download'));
        expect(client.agentDownloadStarts).toBe(1);
        await tick();
        expect(screen.getByTestId('agent-download-row')).toBeTruthy();
        await tick();
        await tick();
        expect(client.flagshipAgentSets).toEqual(['gaiacpp']);
        expect(screen.getByRole('radio', { name: /gaiacpp/, checked: true })).toBeTruthy();
    });

    it('follows a download the PC started, and does not switch when it finishes', async () => {
        jest.useFakeTimers();
        const client = await mount({ agentPrograms: listing({}, { download: running(10) }), agentDownloads: [running(100, 'done')] });
        expect(await screen.findByTestId('agent-download-row')).toBeTruthy();
        await tick();
        await tick();
        expect(client.agentDownloadStarts).toBe(0);
        expect(client.flagshipAgentSets).toEqual([]);
    });

    it('says the download stopped when the PC restarted, with Retry', async () => {
        jest.useFakeTimers();
        await mount({ agentPrograms: listing({}, { download: running(30) }), agentDownloads: [IDLE] });
        await screen.findByTestId('agent-download-row');
        await tick();
        expect(screen.getByText(t('setup.agent.downloadInterrupted'))).toBeTruthy();
        expect(screen.getByTestId('agent-download-retry')).toBeTruthy();
    });

    it('shows a saved agent this version cannot run with nothing selected', async () => {
        await mount({ agentPrograms: listing({ installed: true, can_download: false }, { current: 'gaiacode' }) });
        expect(await screen.findByRole('radio', { name: /gaiapy/ })).toBeTruthy();
        expect(screen.queryByRole('radio', { checked: true })).toBeNull();
    });

    it('a switch the PC refuses goes back to the agent before and says it is done on the PC, not an error', async () => {
        const client = await mount({ agentPrograms: listing({ installed: true, can_download: false }), flagshipAgentError: new GaiaApiError(403, PC_ONLY_REFUSAL) });
        await fireEvent.press(await screen.findByTestId('agent-choice-gaiacpp'));
        expect(await screen.findByTestId('agent-choice-save-pc-only')).toBeTruthy();
        expect(client.flagshipAgentSets).toEqual(['gaiacpp']);
        expect(screen.getByRole('radio', { name: /gaiapy/, checked: true })).toBeTruthy();
        expect(screen.queryByText(/Couldn't switch the agent/)).toBeNull();
    });

    it('a refused Download puts the button back and says it is done on the PC', async () => {
        await mount({ agentPrograms: listing(), agentDownloadStart: new GaiaApiError(403, PC_ONLY_REFUSAL) });
        await fireEvent.press(await screen.findByTestId('agent-choice-download'));
        expect(await screen.findByTestId('agent-choice-download-pc-only')).toBeTruthy();
        expect(screen.getByTestId('agent-choice-download')).toBeTruthy();
        expect(screen.queryByTestId('agent-download-row')).toBeNull();
    });

    it('says a terminal session runs the other agent, and choosing the saved one again re-saves it and clears the note', async () => {
        const client = await mount({ agentPrograms: listing({ installed: true, can_download: false }, { running: 'gaiacpp' }) });
        const note = await screen.findByTestId('agent-choice-running-other');
        expect(JSON.stringify(note.children)).toMatch(/gaiacpp.*is answering right now: a terminal session started it\. Choose.*gaiapy.*again/);
        expect((note.props as { accessibilityLiveRegion: string }).accessibilityLiveRegion).toBe('polite');
        await fireEvent.press(screen.getByTestId('agent-choice-gaiapy'));
        await waitFor(() => expect(client.flagshipAgentSets).toEqual(['gaiapy']));
        await waitFor(() => expect(screen.queryByTestId('agent-choice-running-other')).toBeNull());
    });

    it('says nothing about what runs when it is the saved agent, and picking it again saves nothing', async () => {
        const client = await mount({ agentPrograms: listing({ installed: true, can_download: false }, { running: 'gaiapy' }) });
        await fireEvent.press(await screen.findByTestId('agent-choice-gaiapy'));
        expect(screen.queryByTestId('agent-choice-running-other')).toBeNull();
        expect(client.flagshipAgentSets).toEqual([]);
    });

    it('a switch refused while a terminal answers says so in our words', async () => {
        await mount({
            agentPrograms: listing({ installed: true, can_download: false }),
            flagshipAgentError: new GaiaApiError(409, 'busy', undefined, undefined, { reason: 'agent_switch_terminal_busy' }),
        });
        await fireEvent.press(await screen.findByTestId('agent-choice-gaiacpp'));
        expect(await screen.findByText(/GAIA is answering in a terminal window, and switching agents now would cut that answer off/)).toBeTruthy();
    });

    it.each([
        ['one agent that runs', ONE_AGENT],
        ['a list that failed', new GaiaApiError(500, 'unreadable')],
        ['a list refused to this phone', new GaiaApiError(403, PC_ONLY_REFUSAL)],
    ])('shows nothing with %s', async (_name, agentPrograms) => {
        await mount({ agentPrograms });
        await new Promise((r) => setTimeout(r, 50));
        expect(screen.queryAllByText(/./)).toEqual([]);
        expect(screen.queryAllByRole('button')).toEqual([]);
    });

    it('with the one agent missing offers its download, follows it and then goes away', async () => {
        jest.useFakeTimers();
        const client = await mount({ agentPrograms: withAgent(ONE_AGENT, { installed: false, can_download: true }), agentDownloads: [running(50), running(100, 'done')] });
        expect(await screen.findByText(t('newChat.agent.missing'))).toBeTruthy();
        expect(screen.queryByRole('radio')).toBeNull();
        expect(screen.getByTestId('one-agent-alert-tint')).toBeTruthy();
        expect(screen.getByTestId('one-agent-download')).toHaveTextContent('Download the GAIA agent');
        expect((screen.getByTestId('one-agent-download').props as { accessibilityLabel: string }).accessibilityLabel).toBe('Download the GAIA agent');
        await fireEvent.press(screen.getByTestId('one-agent-download'));
        expect(client.agentDownloadStarts).toBe(1);
        await tick();
        expect(screen.getByTestId('agent-download-row')).toBeTruthy();
        await tick();
        await tick();
        expect(screen.queryByTestId('one-agent')).toBeNull();
        expect(client.flagshipAgentSets).toEqual([]);
    });

    it('with the one agent from another GAIA release offers the update', async () => {
        await mount({ agentPrograms: withAgent(ONE_AGENT, { can_download: true, update_available: true, version: '0.28.1' }) });
        expect(await screen.findByTestId('one-agent-download')).toHaveTextContent(t('setup.agent.update'));
        expect(screen.queryByText(t('newChat.agent.missing'))).toBeNull();
        expect(screen.queryByTestId('one-agent-alert')).toBeNull();
        expect((screen.getByTestId('one-agent-download').props as { accessibilityLabel: string }).accessibilityLabel).toBe('Update the GAIA agent');
        expect(screen.getByText(/^Your PC's GAIA agent is version \W*0\.28\.1/)).toBeTruthy();
    });

    it('with the one agent missing and no download for it says why', async () => {
        await mount({ agentPrograms: withAgent(ONE_AGENT, { installed: false, unavailable_code: 'unreachable', unavailable_reason: 'Offline.' }) });
        expect(await screen.findByText(/GAIA couldn't get its details from the download server/)).toBeTruthy();
        expect(screen.queryByTestId('one-agent-download')).toBeNull();
    });

    it('a refused download of the one agent says it is done on the PC and keeps the button', async () => {
        await mount({ agentPrograms: withAgent(ONE_AGENT, { installed: false, can_download: true }), agentDownloadStart: new GaiaApiError(403, PC_ONLY_REFUSAL) });
        await fireEvent.press(await screen.findByTestId('one-agent-download'));
        expect(await screen.findByTestId('one-agent-pc-only')).toBeTruthy();
        expect(screen.getByTestId('one-agent-download')).toBeTruthy();
    });

    it('a row reads the plain name before the id, in its text and for a screen reader', async () => {
        await mount({ agentPrograms: listing({ installed: true, can_download: false }) });
        const row = await screen.findByTestId('agent-choice-gaiapy');
        const label = (row.props as { accessibilityLabel: string }).accessibilityLabel;
        expect(label.indexOf('Full\u2011featured')).toBeGreaterThanOrEqual(0);
        expect(label.indexOf('Full\u2011featured')).toBeLessThan(label.indexOf('gaiapy'));
        const text = JSON.stringify(row.children ?? row);
        expect(text.indexOf('Full\u2011featured')).toBeLessThan(text.indexOf('gaiapy'));
    });
});
