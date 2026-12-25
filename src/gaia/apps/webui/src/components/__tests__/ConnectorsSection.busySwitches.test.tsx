// Copyright(C) 2026 Advanced Micro Devices, Inc. All rights reserved.
// SPDX-License-Identifier: MIT

/** A switch whose save is running shows a spinner on it and aria-busy; scope switches queue instead of freezing. */

import { describe, it, expect, vi, beforeEach } from 'vitest';
import { act, render, screen, fireEvent, waitFor } from '@testing-library/react';
import type { AgentInfo, ConnectorRow } from '../../types';

vi.mock('../../services/api', () => ({
    listConnectors: vi.fn(),
    listAgentMcps: vi.fn(),
    getConnector: vi.fn(),
    disableConnector: vi.fn(),
    enableConnector: vi.fn(),
    listConnectorGrants: vi.fn(),
    listConnectorActivations: vi.fn(),
    grantConnectorAgent: vi.fn(),
    revokeConnectorAgentGrant: vi.fn(),
    activateConnectorAgent: vi.fn(),
    deactivateConnectorAgent: vi.fn(),
}));

vi.mock('../../hooks/useConnectorsSSE', () => ({
    useConnectorsSSE: () => {},
}));

vi.mock('../LiveAnnouncer', () => import('../../test/announcerMock'));

import * as api from '../../services/api';
import { useChatStore } from '../../stores/chatStore';
import { ConnectorsSection } from '../ConnectorsSection';

const mocked = vi.mocked(api);
const AGENT = 'custom/helper';

const row = {
    id: 'mcp-git', display_name: 'Git', icon: null, category: 'developer', tier: 'core', type: 'mcp_server',
    description: '', product_url: null, docs_url: null, configured: true, configurable: true, config_error: null,
    enabled: true, account_id: null, scopes: [], activations: {}, last_tested_at: null, mcp_env_keys: [],
} as unknown as ConnectorRow;

function deferred() {
    let resolve: () => void = () => undefined;
    const promise = new Promise<void>((r) => { resolve = r; });
    return { promise, resolve: () => act(async () => { resolve(); await promise; }) };
}

async function open() {
    render(<ConnectorsSection />);
    fireEvent.click(await screen.findByText('Git'));
}

beforeEach(() => {
    vi.clearAllMocks();
    mocked.listConnectors.mockResolvedValue({ connectors: [row] } as never);
    mocked.listAgentMcps.mockResolvedValue({ agent_mcps: [] } as never);
    mocked.listConnectorGrants.mockResolvedValue({ grants: { [AGENT]: ['read'] } } as never);
    mocked.listConnectorActivations.mockResolvedValue({ activations: {} } as never);
    useChatStore.setState({
        agents: [
            { id: 'a', name: 'Helper', namespaced_agent_id: AGENT, required_connections: [{ connector_id: 'mcp-git', scopes: ['read', 'write'] }] },
            { id: 'b', name: 'Other', namespaced_agent_id: 'custom/other', required_connections: [{ connector_id: 'mcp-git', scopes: ['read'] }] },
        ] as unknown as AgentInfo[],
    });
});

const spinners = (el: Element) => el.parentElement!.querySelectorAll('.toggle-spinner').length;

describe('busy switches', () => {
    it('the connector switch shows a spinner and aria-busy while the save runs', async () => {
        const pending = deferred();
        mocked.disableConnector.mockReturnValue(pending.promise as never);
        await open();
        const sw = await screen.findByRole('checkbox', { name: 'Disable this MCP server' });
        expect(sw).not.toHaveAttribute('aria-busy');

        fireEvent.click(sw);

        await waitFor(() => expect(sw).toHaveAttribute('aria-busy', 'true'));
        expect(spinners(sw)).toBe(1);
        await pending.resolve();
        await waitFor(() => expect(sw).not.toHaveAttribute('aria-busy'));
        expect(spinners(sw)).toBe(0);
    });

    it('a scope switch spins on the one being saved, the others stay enabled and their change queues', async () => {
        const first = deferred();
        const second = deferred();
        mocked.grantConnectorAgent.mockReturnValueOnce(first.promise).mockReturnValueOnce(second.promise);
        await open();
        const card = (await screen.findAllByText('Helper'))[0].closest('.grant-agent-card') as HTMLElement;
        const [read, write] = Array.from(card.querySelectorAll<HTMLInputElement>('.grant-scope-item input'));
        expect(read.checked).toBe(true);

        fireEvent.click(write);
        await waitFor(() => expect(mocked.grantConnectorAgent).toHaveBeenCalledWith('mcp-git', AGENT, ['read', 'write']));
        expect(write).toHaveAttribute('aria-busy', 'true');
        expect(spinners(write)).toBe(1);
        expect(read).toBeEnabled();
        expect(read).not.toHaveAttribute('aria-busy');

        fireEvent.click(read);
        expect(mocked.grantConnectorAgent).toHaveBeenCalledTimes(1);
        expect(read).toHaveAttribute('aria-busy', 'true');

        await first.resolve();
        await waitFor(() => expect(mocked.grantConnectorAgent).toHaveBeenCalledTimes(2));
        expect(mocked.grantConnectorAgent).toHaveBeenLastCalledWith('mcp-git', AGENT, ['write']);
        expect(write).not.toHaveAttribute('aria-busy');
        await second.resolve();
        await waitFor(() => expect(read).not.toHaveAttribute('aria-busy'));
        expect(spinners(read)).toBe(0);
    });

    it('the per-agent activation switch spins while its save runs', async () => {
        const pending = deferred();
        mocked.activateConnectorAgent.mockReturnValue(pending.promise as never);
        await open();
        await screen.findAllByText('Helper');
        const activation = Array.from(document.querySelectorAll<HTMLInputElement>('.grant-agent-card')).find((c) => /in chat/.test(c.textContent ?? '') && c.textContent!.includes('Helper'))!.querySelector('input')!;
        fireEvent.click(activation);
        await waitFor(() => expect(activation).toHaveAttribute('aria-busy', 'true'));
        expect(spinners(activation)).toBe(1);
        await pending.resolve();
        await waitFor(() => expect(activation).not.toHaveAttribute('aria-busy'));
    });
});
