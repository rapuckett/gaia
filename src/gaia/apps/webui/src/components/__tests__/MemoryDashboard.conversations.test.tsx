// Copyright(C) 2025-2026 Advanced Micro Devices, Inc. All rights reserved.
// SPDX-License-Identifier: MIT

import { beforeEach, expect, it, vi } from 'vitest';
import { fireEvent, render, screen } from '@testing-library/react';
import { MemoryDashboard } from '../MemoryDashboard';
import * as memoryApi from '../../services/memoryApi';
import { useChatStore } from '../../stores/chatStore';
import type { Session } from '../../types';
import { PYTHON_MEMORY_STORE } from '../../test/memoryStore';

vi.mock('../../services/memoryApi');

const mockedApi = vi.mocked(memoryApi);

const TITLED_ID = 'c2639b15-1111-2222-3333-444455556666';
const DELETED_ID = 'deadbeef-1111-2222-3333-444455556666';

beforeEach(() => {
    vi.resetAllMocks();
    mockedApi.getMemoryStats.mockResolvedValue({
        knowledge: {
            total: 0, total_retrievals: 0, by_category: {}, by_context: {}, sensitive_count: 0,
            entity_count: 0, avg_confidence: 0, oldest: null, newest: null,
        },
        conversations: { total_turns: 2, total_sessions: 2, first_session: null, last_session: null },
        tools: { total_calls: 0, unique_tools: 0, overall_success_rate: 0, total_errors: 0 },
        temporal: { upcoming_count: 0, overdue_count: 0 },
        db_size_bytes: 0,
    } as never);
    mockedApi.getMemoryActivity.mockResolvedValue([]);
    mockedApi.getKnowledge.mockResolvedValue({ items: [], total: 0 });
    mockedApi.getToolSummary.mockResolvedValue([]);
    mockedApi.getMemoryConversations.mockResolvedValue([
        { session_id: TITLED_ID, turn_count: 2, first_message: 'Please remember teal', last_activity: '2026-10-16T00:00:00Z', consolidated: false },
        { session_id: DELETED_ID, turn_count: 1, first_message: 'Old chat', last_activity: '2026-10-15T00:00:00Z', consolidated: false },
    ] as never);
    mockedApi.getConversationDetail.mockResolvedValue([]);
    mockedApi.getUpcomingItems.mockResolvedValue([]);
    mockedApi.getEmbeddingCoverage.mockResolvedValue({
        total_items: 0, with_embedding: 0, without_embedding: 0, coverage_pct: 0,
    });
    mockedApi.getEntities.mockResolvedValue([]);
    mockedApi.listGoals.mockResolvedValue({ goals: [], total: 0 });
    mockedApi.getGoalStats.mockResolvedValue({ goals: {}, tasks: {} });
    mockedApi.getMemoryStore.mockResolvedValue(PYTHON_MEMORY_STORE);
    mockedApi.getMemorySettings.mockResolvedValue({
        memory_enabled: true, mcp_memory_enabled: false, system_discovery_consent: false,
    });
    useChatStore.setState({
        sessions: [{ id: TITLED_ID, title: 'Remember teal and Calgary office' } as Session],
        currentSessionId: null,
        showMemoryDashboard: true,
    });
});

it('labels a conversation by its chat title, not its session ID', async () => {
    render(<MemoryDashboard />);
    // Stats and the knowledge table live under Advanced.
    fireEvent.click(screen.getByRole('tab', { name: /Advanced/ }));

    expect(await screen.findByText('Remember teal and Calgary office')).toBeInTheDocument();
    expect(screen.queryByText(/c2639b15/)).not.toBeInTheDocument();
});

it('keeps the short ID for a chat the sidebar no longer has', async () => {
    render(<MemoryDashboard />);
    // Stats and the knowledge table live under Advanced.
    fireEvent.click(screen.getByRole('tab', { name: /Advanced/ }));

    expect(await screen.findByText('deadbeef...')).toBeInTheDocument();
});

it('opens the chat from the conversation detail', async () => {
    render(<MemoryDashboard />);
    // Stats and the knowledge table live under Advanced.
    fireEvent.click(screen.getByRole('tab', { name: /Advanced/ }));
    fireEvent.click(await screen.findByText('Remember teal and Calgary office'));
    fireEvent.click(await screen.findByRole('button', { name: 'Open chat' }));

    expect(useChatStore.getState().currentSessionId).toBe(TITLED_ID);
    expect(useChatStore.getState().showMemoryDashboard).toBe(false);
});

it('labels a conversation search hit by its chat title', async () => {
    mockedApi.searchMemoryConversations.mockResolvedValue([
        { id: 7, session_id: TITLED_ID, role: 'user', content: 'My favourite colour is teal', context: 'global', timestamp: '2026-10-16T00:00:00Z' },
    ] as never);
    render(<MemoryDashboard />);
    // Stats and the knowledge table live under Advanced.
    fireEvent.click(screen.getByRole('tab', { name: /Advanced/ }));
    await screen.findByText('Remember teal and Calgary office');
    fireEvent.change(screen.getByLabelText('Search conversations'), { target: { value: 'teal' } });

    expect(await screen.findByText('My favourite colour is teal')).toBeInTheDocument();
    expect(screen.getByText('Remember teal and Calgary office')).toBeInTheDocument();
    expect(screen.queryByText(/c2639b15/)).not.toBeInTheDocument();
});

it('opens a conversation row from the keyboard', async () => {
    render(<MemoryDashboard />);
    fireEvent.click(screen.getByRole('tab', { name: /Advanced/ }));
    const row = (await screen.findByText('Remember teal and Calgary office')).closest('.mem-conv-item') as HTMLElement;

    expect(row).toHaveAttribute('tabindex', '0');
    fireEvent.keyDown(row, { key: 'Enter' });

    expect(mockedApi.getConversationDetail).toHaveBeenCalledWith(TITLED_ID);
});

it('names the knowledge row action buttons', async () => {
    mockedApi.getKnowledge.mockResolvedValue({
        items: [{
            id: 'k1', category: 'fact', content: 'Likes teal', domain: null, source: 'user',
            confidence: 0.8, metadata: null, use_count: 0, context: 'global', sensitive: false,
            entity: null, created_at: '2026-10-01T10:00:00+00:00', updated_at: '2026-10-01T10:00:00+00:00',
            last_used: null, due_at: null, reminded_at: null, superseded_by: null,
        }],
        total: 1, offset: 0, limit: 25,
    } as never);
    render(<MemoryDashboard />);
    fireEvent.click(screen.getByRole('tab', { name: /Advanced/ }));
    await screen.findByText('Likes teal');

    expect(screen.getByRole('button', { name: 'Edit' })).toBeInTheDocument();
    expect(screen.getByRole('button', { name: 'Mark sensitive' })).toBeInTheDocument();
    expect(screen.getByRole('button', { name: /Copy ID/i })).toBeInTheDocument();
});
