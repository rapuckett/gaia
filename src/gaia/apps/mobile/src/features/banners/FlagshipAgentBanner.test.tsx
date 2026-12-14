// Copyright(C) 2026 Advanced Micro Devices, Inc. All rights reserved.
// SPDX-License-Identifier: MIT

import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { fireEvent, render, screen, waitFor } from '@testing-library/react-native';
import type { ReactNode } from 'react';
import { Platform, StyleSheet } from 'react-native';
import { SafeAreaProvider } from 'react-native-safe-area-context';

import { FLAGSHIP_AGENT_ID } from '@webui/utils/newTask';

import type { AgentInstallStatus } from '@/api/client.types';
import { GaiaApiError } from '@/api/errors';
import { useDeviceRefused } from '@/api/routeAccess';
import { createFakeClient, type FakeClientData } from '@/api/fake';
import { GaiaClientProvider } from '@/data';
import { translator } from '@/i18n/useT';
import { ThemeProvider } from '@/ui';

import { FlagshipAgentBanner } from './FlagshipAgentBanner';

jest.mock('@/api/routeAccess', () => ({ ...jest.requireActual('@/api/routeAccess'), useDeviceRefused: jest.fn(() => false) }));
const refused = useDeviceRefused as jest.Mock;
beforeEach(() => refused.mockReturnValue(false));

const t = translator('en');

function status(state: Partial<AgentInstallStatus>): AgentInstallStatus {
    return { id: FLAGSHIP_AGENT_ID, status: 'installing', phase: 'download', percent: 0, version: null, error: null, ...state };
}

async function mount(data: FakeClientData) {
    const client = createFakeClient({ agents: [], ...data });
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
    await render(<FlagshipAgentBanner />, { wrapper: wrap });
    return client;
}

describe('FlagshipAgentBanner', () => {
    it('follows the install from the PC: percent, then the agent appears', async () => {
        const client = await mount({ installStatuses: [status({ percent: 40 }), status({ status: 'completed', percent: 100 })] });
        fireEvent.press(await screen.findByText(t('agentNotice.install')));
        expect(await screen.findByText(t('agentNotice.installing', { percent: 40 }))).toBeTruthy();
        expect(client.installs).toEqual([FLAGSHIP_AGENT_ID]);
    });

    it('shows the PC reason when the install fails, and offers Try again', async () => {
        await mount({ installStatuses: [status({ status: 'failed', error: 'disk full' })] });
        fireEvent.press(await screen.findByText(t('agentNotice.install')));
        expect(await screen.findByText(t('mobileApp.agentNotice.failed'))).toBeTruthy();
        const detail = screen.getByText('disk full');
        expect(StyleSheet.flatten(detail.props.style)).toMatchObject({ writingDirection: 'ltr' });
        expect(screen.getByText(t('agentNotice.retry'))).toBeTruthy();
    });

    it('says there is no build for this PC and offers no install', async () => {
        await mount({ setupChecks: [{ ready: false, no_agent_build: true, steps: [] }] });
        await waitFor(() => expect(screen.getByText(t('agentNotice.noBuild'))).toBeTruthy());
        expect(screen.queryByText(t('agentNotice.install'))).toBeNull();
    });

    it('renders nothing while the agent is installed', async () => {
        await mount({ agents: undefined });
        await waitFor(() => expect(screen.queryByTestId('flagship-notice')).toBeNull());
    });

    it('offers no install, only the PC-only notice, when the PC refuses it for this phone', async () => {
        refused.mockReturnValue(true);
        await mount({});
        expect(await screen.findByText(`${t('agentNotice.missing')} ${t('mobileApp.settings.pcOnly')}`)).toBeTruthy();
        expect(screen.queryByText(t('agentNotice.install'))).toBeNull();
    });

    it('turns to the PC-only notice when the install itself is refused (403)', async () => {
        const client = await mount({});
        client.installAgent = async () => {
            throw new GaiaApiError(403, 'Do this on the PC.');
        };
        fireEvent.press(await screen.findByText(t('agentNotice.install')));
        expect(await screen.findByText(`${t('agentNotice.missing')} ${t('mobileApp.settings.pcOnly')}`)).toBeTruthy();
    });
});

describe('FlagshipAgentBanner motion', () => {
    it('draws its notice inside an animated view, so it fades and collapses instead of popping', async () => {
        if (Platform.OS === 'web') return;
        await mount({ installStatuses: [status({ percent: 40 })] });
        const notice = await screen.findByTestId('flagship-notice');
        let animated = false;
        for (let up = notice.parent as { parent: unknown; props: Record<string, unknown> } | null; up; up = up.parent as typeof up) {
            if (typeof up.props.exiting === 'function') animated = true;
        }
        expect(animated).toBe(true);
    });
});
