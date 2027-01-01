// Copyright(C) 2026 Advanced Micro Devices, Inc. All rights reserved.
// SPDX-License-Identifier: MIT

import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { fireEvent, render, screen, waitFor } from '@testing-library/react-native';
import { Platform } from 'react-native';
import { SafeAreaProvider } from 'react-native-safe-area-context';

import type { Settings } from '@/api/client.types';
import { PC_ONLY_REFUSAL } from '@/api/constants';
import { GaiaApiError } from '@/api/errors';
import { createFakeClient, ONE_AGENT, TWO_AGENTS, type FakeClientData } from '@/api/fake';
import { GaiaClientProvider } from '@/data';
import { openSettings } from '@/features/settings/openSettings';
import { translator } from '@/i18n/useT';
import { UIProvider } from '@/ui';

import { AgentChip } from './AgentChip';

jest.mock('expo-router', () => ({ useIsFocused: () => true, router: { replace: jest.fn() } }));
jest.mock('@/features/settings/openSettings', () => ({ openSettings: jest.fn() }));

const describeNative = Platform.OS === 'web' ? describe.skip : describe;
const t = translator('en');
const SETTINGS = {
    custom_model: null, model_status: null, dynamic_tools: false, dynamic_tools_locked: false,
    agent_mode: 'manual', network_policy: 'cloud_allowed', flagship_agent: 'gaiapy', gaiacpp_available: true,
} as Settings;

const FRAME = { frame: { x: 0, y: 0, width: 390, height: 800 }, insets: { top: 0, left: 0, right: 0, bottom: 0 } };
const opts = { includeHiddenElements: true };

const show = (agent: Settings['flagship_agent'], line = false, overrides: Partial<ReturnType<typeof createFakeClient>> = {}, agentPrograms: FakeClientData['agentPrograms'] = TWO_AGENTS) =>
    render(
        <SafeAreaProvider initialMetrics={FRAME}>
            <UIProvider>
                <QueryClientProvider client={new QueryClient({ defaultOptions: { queries: { retry: false } } })}>
                    <GaiaClientProvider client={{ ...createFakeClient({ settings: { ...SETTINGS, flagship_agent: agent }, agentPrograms }), ...overrides }}>
                        <AgentChip line={line} />
                    </GaiaClientProvider>
                </QueryClientProvider>
            </UIProvider>
        </SafeAreaProvider>,
    );

describeNative('the Fast and light chip', () => {
    it('shows while gaiacpp is the agent, with its title as the hint, and opens a menu of the agents', async () => {
        await show('gaiacpp');
        const chip = await screen.findByTestId('agent-chip');
        expect(chip.props.accessibilityHint).toContain(t('composer.agentFastTitle'));
        await fireEvent.press(chip);
        expect(await screen.findByText(t('agentMenu.label'), opts)).toBeTruthy();
        expect(screen.getByText(t('agentMenu.gaiapyNote'), opts)).toBeTruthy();
        await fireEvent.press(screen.getByTestId('agent-menu-settings', opts));
        expect(openSettings).toHaveBeenCalledWith('model');
    });

    it('switches back to the full agent and leaves the menu', async () => {
        const updateSettings = jest.fn().mockResolvedValue({ ...SETTINGS, flagship_agent: 'gaiapy' });
        await show('gaiacpp', false, { updateSettings });
        await fireEvent.press(await screen.findByTestId('agent-chip'));
        await fireEvent.press(await screen.findByTestId('agent-menu-gaiapy', opts));
        expect(updateSettings).toHaveBeenCalledWith({ flagship_agent: 'gaiapy' });
        await waitFor(() => expect(screen.queryByTestId('agent-chip')).toBeNull());
    });

    it('goes away when the PC was updated to one agent since the list was read, and a switch is stored as that agent', async () => {
        const updateSettings = jest.fn().mockResolvedValue({ ...SETTINGS, flagship_agent: 'gaiacpp' });
        const getAgentPrograms = jest.fn().mockResolvedValue(ONE_AGENT).mockResolvedValueOnce(TWO_AGENTS);
        await show('gaiacpp', false, { updateSettings, getAgentPrograms });
        await fireEvent.press(await screen.findByTestId('agent-chip'));
        await fireEvent.press(await screen.findByTestId('agent-menu-gaiapy', opts));
        await waitFor(() => expect(screen.queryByTestId('agent-chip', opts)).toBeNull());
        expect(getAgentPrograms).toHaveBeenCalledTimes(2);
        expect(updateSettings).toHaveBeenCalledWith({ flagship_agent: 'gaiapy' });
    });

    it('while a switch saves, the chosen row shows busy and the other row is dimmed and not pressable', async () => {
        const updateSettings = jest.fn(() => new Promise<never>(() => undefined));
        await show('gaiacpp', false, { updateSettings });
        await fireEvent.press(await screen.findByTestId('agent-chip'));
        await fireEvent.press(await screen.findByTestId('agent-menu-gaiapy', opts));
        const busyAbove = (testID: string) => {
            for (let node = screen.getByTestId(testID, opts).parent; node; node = node.parent) if (node.props['aria-busy'] !== undefined) return node.props['aria-busy'];
            return undefined;
        };
        await waitFor(() => expect(busyAbove('agent-menu-gaiapy')).toBe(true));
        expect(busyAbove('agent-menu-gaiacpp')).toBe(false);
        expect(screen.getByTestId('agent-menu-gaiacpp', opts).props.onClick).toBeUndefined();
    });

    it('names the chats that block a refused switch', async () => {
        const body = { status: 'agent_switch_chat_busy', chats: [{ id: 'c1', title: 'Trip plan', waiting: true }] };
        const updateSettings = jest.fn().mockRejectedValue(new GaiaApiError(409, 'busy', undefined, undefined, body));
        await show('gaiacpp', false, { updateSettings });
        await fireEvent.press(await screen.findByTestId('agent-chip'));
        await fireEvent.press(await screen.findByTestId('agent-menu-gaiapy', opts));
        expect(await screen.findByText(t.plural('setup.agent.error.chatWaiting', 1), opts)).toBeTruthy();
        expect(screen.getByText(t('setup.agent.openBusyChat', { title: 'Trip plan' }), opts)).toBeTruthy();
    });

    it('says a terminal window is answering when the switch is refused for it', async () => {
        const updateSettings = jest.fn().mockRejectedValue(new GaiaApiError(409, 'busy', undefined, undefined, { status: 'agent_switch_terminal_busy' }));
        await show('gaiacpp', false, { updateSettings });
        await fireEvent.press(await screen.findByTestId('agent-chip'));
        await fireEvent.press(await screen.findByTestId('agent-menu-gaiapy', opts));
        expect(await screen.findByText(t('setup.agent.error.terminalBusy'), opts)).toBeTruthy();
    });

    it('shows nothing for the default agent', async () => {
        await show('gaiapy');
        await screen.findByTestId('agent-chip').then(
            () => {
                throw new Error('the chip showed for gaiapy');
            },
            () => undefined,
        );
        expect(screen.queryByTestId('agent-chip')).toBeNull();
    });

    it('on the new chat shows the label itself for gaiacpp and opens the same menu', async () => {
        await show('gaiacpp', true);
        const line = await screen.findByTestId('agent-line');
        expect(screen.getByText(t('setup.agent.gaiacpp'))).toBeTruthy();
        await fireEvent.press(line);
        expect(await screen.findByText(t('agentMenu.label'), opts)).toBeTruthy();
    });

    it.each([
        ['lists one agent', ONE_AGENT, {}],
        ['has not answered yet', undefined, { getAgentPrograms: () => new Promise<never>(() => undefined) }],
        ['fails to list its agents', new GaiaApiError(500, 'unreadable'), {}],
        ['refuses this phone the list', new GaiaApiError(403, PC_ONLY_REFUSAL), {}],
    ])('shows nothing in either form while the PC %s', async (_name, agentPrograms, overrides) => {
        await show('gaiacpp', false, overrides, agentPrograms);
        await new Promise((r) => setTimeout(r, 50));
        expect(screen.queryByTestId('agent-chip', opts)).toBeNull();
        await screen.unmount();
        await show('gaiacpp', true, overrides, agentPrograms);
        await new Promise((r) => setTimeout(r, 50));
        expect(screen.queryByTestId('agent-line', opts)).toBeNull();
    });

    it('on the new chat shows nothing for gaiapy', async () => {
        await show('gaiapy', true);
        await new Promise((r) => setTimeout(r, 50));
        expect(screen.queryByTestId('agent-line')).toBeNull();
    });
});
