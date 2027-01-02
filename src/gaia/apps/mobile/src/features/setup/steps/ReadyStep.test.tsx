// Copyright(C) 2026 Advanced Micro Devices, Inc. All rights reserved.
// SPDX-License-Identifier: MIT

import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { act, fireEvent, render, screen, waitFor } from '@testing-library/react-native';
import { router } from 'expo-router';
import type { ReactNode } from 'react';
import { StyleSheet } from 'react-native';
import { SafeAreaProvider } from 'react-native-safe-area-context';

import { isolate } from '@webui/i18n/registry';
import type { Settings, StartCard } from '@webui/types';

import type { SetupPlan, SetupRunStatus } from '@/api/client.types';
import { createFakeClient, ONE_AGENT, TWO_AGENTS, type FakeClientData } from '@/api/fake';
import { GaiaClientProvider } from '@/data';
import { translator } from '@/i18n/useT';
import { ThemeProvider } from '@/ui';

import type { SetupStepContext } from '../SetupScreen';
import { ReadyStep } from './ReadyStep';

jest.mock('expo-router', () => ({ useIsFocused: () => true, router: { replace: jest.fn() } }));

const run: SetupRunStatus = { state: 'ready', chat_model: 'Gemma-4-E4B-it-GGUF' };

async function mount(finish: () => void, plan?: SetupPlan, extraCards: StartCard[] = [], pc: FakeClientData = {}) {
    const client = createFakeClient({
        ...pc,
        activeModel: { provider: 'local', model: 'old', display_name: 'old', label: null, remote: false, is_default: true, downloaded: true },
        start: {
            cards: [{ skill: 'summarize', title: 'Summarize', note: 'Any text', prompt: 'Summarize this', needs_input: true }, ...extraCards],
            working_folder: { path: '/home/test', name: 'test', gaia_folder: false, choosable: true },
        },
    });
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
    const ctx: SetupStepContext = { stage: 'ready', run, plan, locked: false, again: false, goTo: () => undefined, startedRun: () => undefined, finish };
    await render(<ReadyStep ctx={ctx} />, { wrapper: wrap });
    return client;
}

describe('ReadyStep', () => {
    it('selects the tested model, then finishes setup', async () => {
        const finish = jest.fn();
        const client = await mount(finish);
        fireEvent.press(screen.getByText('Start chatting'));
        await waitFor(() => expect(finish).toHaveBeenCalledTimes(1));
        expect(client.selected).toEqual(['Gemma-4-E4B-it-GGUF']);
        expect(router.replace).not.toHaveBeenCalled();
    });

    it('a starter card finishes setup and opens a new chat with its prompt', async () => {
        const finish = jest.fn();
        await mount(finish);
        fireEvent.press(await screen.findByText('Summarize'));
        await waitFor(() => expect(finish).toHaveBeenCalledTimes(1));
        expect(router.replace).toHaveBeenCalledWith({ pathname: '/new', params: expect.objectContaining({ prompt: 'Summarize this' }) });
    });

    it('sets a model name in its own left-to-right run so it never splits mid-word', async () => {
        const entry = { id: 'e', name: 'EmbeddingGemma 300M', roles: ['embedding'], recipe: null, downloaded: true, gaia_model: true, planned: true, skipped: false };
        const chat = { ...entry, id: 'Gemma-4-E4B-it-GGUF', name: 'Gemma 4 E4B', roles: ['chat'] };
        await mount(jest.fn(), { catalog: [chat, entry], vision_model: null } as unknown as SetupPlan, [], { agentPrograms: TWO_AGENTS });
        const style = StyleSheet.flatten((await screen.findByTestId('ready-row-documents')).props.style);
        expect(style.writingDirection).toBe('ltr');
    });

    describe('the documents line', () => {
        const embed = { id: 'e', name: 'EmbeddingGemma 300M', roles: ['embedding'], recipe: null, downloaded: true, gaia_model: true, planned: true, skipped: false };
        const plan = { catalog: [embed], vision_model: null } as unknown as SetupPlan;
        const t = translator('en');
        const noted = (key: 'setup.ready.documentsSearchNote' | 'setup.ready.documentsWordsNote') => `${isolate(embed.name, 'ltr')} · ${t(key)}`;
        const onFast = { settings: { flagship_agent: 'gaiacpp' } as Settings };

        it.each([
            ['says how chats search on a PC with one agent', { agentPrograms: ONE_AGENT }, noted('setup.ready.documentsSearchNote')],
            ['says words only on an older PC running Fast and light', { ...onFast, agentPrograms: { ...TWO_AGENTS, current: 'gaiacpp' as const } }, noted('setup.ready.documentsWordsNote')],
            ['is only the name on an older PC running Full-featured', { settings: { flagship_agent: 'gaiapy' } as Settings, agentPrograms: TWO_AGENTS }, embed.name],
            ['is only the name while the PC has not said which agents it has', { ...onFast, agentPrograms: new Error('unreadable') }, embed.name],
        ])('%s', async (_name, pc, line) => {
            await mount(jest.fn(), plan, [], pc);
            await act(async () => void (await new Promise((r) => setTimeout(r, 50))));
            expect(screen.getByTestId('ready-row-documents')).toHaveTextContent(line, { exact: true });
        });
    });

    describe('the inbox-triage starter card', () => {
        const mail = { skill: 'inbox-triage', title: 'Triage my inbox', note: 'Reads mail', prompt: 'Triage', needs_input: false };
        const entry = (reads_mail: boolean) => ({ id: 'Gemma-4-E4B-it-GGUF', name: 'Gemma 4 E4B', roles: ['chat'], recipe: null, downloaded: true, gaia_model: true, planned: true, skipped: false, reads_mail });

        it.each([
            { reads_mail: false, shown: false },
            { reads_mail: true, shown: true },
        ])('is shown only when the chat model reads mail (reads_mail: $reads_mail)', async ({ reads_mail, shown }) => {
            await mount(jest.fn(), { catalog: [entry(reads_mail)], vision_model: null } as unknown as SetupPlan, [mail]);
            await screen.findByText('Summarize');
            expect(!!screen.queryByText('Triage my inbox')).toBe(shown);
        });

        it.each([
            ['stays on a PC with one agent', ONE_AGENT, true],
            ['goes on an older PC running Fast and light', { ...TWO_AGENTS, current: 'gaiacpp' as const }, false],
        ])('%s', async (_name, agentPrograms, shown) => {
            await mount(jest.fn(), { catalog: [entry(true)], vision_model: null } as unknown as SetupPlan, [mail], { settings: { flagship_agent: 'gaiacpp' } as Settings, agentPrograms });
            await screen.findByText('Summarize');
            await waitFor(() => expect(!!screen.queryByText('Triage my inbox')).toBe(shown));
        });
    });
});
