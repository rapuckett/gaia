// Copyright(C) 2026 Advanced Micro Devices, Inc. All rights reserved.
// SPDX-License-Identifier: MIT

import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { renderHook, waitFor } from '@testing-library/react-native';
import type { ReactNode } from 'react';

import type { Settings } from '@/api/client.types';
import { PC_ONLY_REFUSAL } from '@/api/constants';
import { GaiaApiError } from '@/api/errors';
import { createFakeClient, ONE_AGENT, TWO_AGENTS, type FakeClientData } from '@/api/fake';

import { agentProgramKeys } from './agentPrograms';
import { useAgentLineup, useHasAgentChoice, useIsFastAgent } from './fastAgent';
import { GaiaClientProvider } from './GaiaClientProvider';

async function mount(data: FakeClientData, flagship: Settings['flagship_agent'] = 'gaiacpp', never = false) {
    const client = createFakeClient({ settings: { flagship_agent: flagship } as Settings, ...data });
    if (never) client.getAgentPrograms = () => new Promise(() => undefined);
    const reads = jest.spyOn(client, 'getAgentPrograms');
    const queryClient = new QueryClient({ defaultOptions: { queries: { retry: false } } });
    const wrapper = ({ children }: { children: ReactNode }) => (
        <QueryClientProvider client={queryClient}>
            <GaiaClientProvider client={client}>{children}</GaiaClientProvider>
        </QueryClientProvider>
    );
    const rendered = <T,>(hook: () => T) => renderHook(hook, { wrapper });
    return { reads, queryClient, rendered };
}

const useAll = () => ({ lineup: useAgentLineup(), choice: useHasAgentChoice(), fast: useIsFastAgent() });

describe('which agents the PC has', () => {
    it('two on an older PC, where gaiacpp is the fast agent', async () => {
        const { rendered } = await mount({ agentPrograms: TWO_AGENTS });
        const { result } = await rendered(useAll);
        await waitFor(() => expect(result.current).toEqual({ lineup: 'two', choice: true, fast: true }));
    });

    it('two on an older PC on Full-featured, with no limits', async () => {
        const { rendered } = await mount({ agentPrograms: { ...TWO_AGENTS, current: 'gaiapy' } }, 'gaiapy');
        const { result } = await rendered(useAll);
        await waitFor(() => expect(result.current).toEqual({ lineup: 'two', choice: true, fast: false }));
    });

    it('one on a PC that lists only gaiacpp: no choice and no limits', async () => {
        const { rendered } = await mount({ agentPrograms: ONE_AGENT });
        const { result } = await rendered(useAll);
        await waitFor(() => expect(result.current).toEqual({ lineup: 'one', choice: false, fast: false }));
    });

    it.each([
        ['failed', new GaiaApiError(500, 'unreadable')],
        ['refused', new GaiaApiError(403, PC_ONLY_REFUSAL)],
    ])('unknown when the listing %s: no choice and no limits', async (_name, agentPrograms) => {
        const { rendered, queryClient } = await mount({ agentPrograms });
        const { result } = await rendered(useAll);
        await waitFor(() => expect(queryClient.getQueryState(agentProgramKeys.list)?.status).toBe('error'));
        expect(result.current).toEqual({ lineup: 'unknown', choice: false, fast: false });
    });

    it('unknown while the listing loads', async () => {
        const { rendered, reads } = await mount({}, 'gaiacpp', true);
        const { result } = await rendered(useAll);
        await waitFor(() => expect(reads).toHaveBeenCalled());
        expect(result.current).toEqual({ lineup: 'unknown', choice: false, fast: false });
    });

    it('asks the PC for no listing when gaiapy is the agent, or when told not to', async () => {
        const { rendered, reads, queryClient } = await mount({ agentPrograms: TWO_AGENTS }, 'gaiapy');
        await rendered(() => [useIsFastAgent(), useAgentLineup(false)]);
        await waitFor(() => expect(queryClient.isFetching()).toBe(0));
        expect(reads).not.toHaveBeenCalled();
    });
});
