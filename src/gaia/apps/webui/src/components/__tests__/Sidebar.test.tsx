// Copyright(C) 2025-2026 Advanced Micro Devices, Inc. All rights reserved.
// SPDX-License-Identifier: MIT

import { act, fireEvent, render, renderHook, screen, waitFor, within } from '@testing-library/react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { Sidebar } from '../Sidebar';
import { useRetryServerWaitingDocs } from '../../hooks/useRetryServerWaitingDocs';
import { useChatStore } from '../../stores/chatStore';
import { flushUndo, resetUndo } from '../../stores/undoStore';
import { useModelStore } from '../../stores/modelStore';
import { useDeviceStore } from '../../stores/deviceStore';
import * as api from '../../services/api';
import type { Document, Session } from '../../types';
import * as messageQueue from '../../utils/messageQueue';
import { INDEX_POLL_MS } from '../../utils/documentLibrary.core';
import { CHAT_DELETE_UNDO_MS } from '../../utils/undo';
import { chatDraftKey, clearSavedDraft, NEW_CHAT_DRAFT_KEY, writeSavedDraft } from '../../utils/savedDraft';

vi.mock('../../services/api');

const mockedApi = vi.mocked(api);

function chat(id: string, title: string, updated: Date): Session {
    return {
        id, title, created_at: updated.toISOString(), updated_at: updated.toISOString(),
        model: '', system_prompt: null, message_count: 2, document_ids: [], inference_remote: false,
    };
}

const SESSIONS = [
    chat('a', 'Fix the build', new Date(2026, 8, 29, 9)),
    chat('b', 'Plan the trip', new Date(2026, 8, 28, 18)),
    chat('c', 'Tax questions', new Date(2026, 7, 1, 12)),
];

beforeEach(() => {
    resetUndo();
    vi.clearAllMocks();
    localStorage.removeItem('gaia.sidebar.tools');
    // Only Date is faked, so RTL's async helpers keep real timers.
    vi.useFakeTimers({ toFake: ['Date'] });
    vi.setSystemTime(new Date(2026, 8, 29, 12));
    mockedApi.deleteSession.mockResolvedValue(undefined);
    mockedApi.searchSessions.mockResolvedValue({ query: '', results: [] });
    useModelStore.setState({
        active: { provider: 'local', model: 'Gemma-4-E4B-it-GGUF', label: 'Gemma', remote: false, is_default: true },
    });
    useChatStore.setState({
        sessions: SESSIONS, currentSessionId: null, runningSessionIds: [], pendingDeleteIds: [],
        sidebarOpen: true, sidebarCollapsed: false, settingsSection: null, documents: [], systemStatus: null,
        showMemoryDashboard: false, showSchedules: false, showDocLibrary: false, messageQueues: {}, locale: 'en',
    });
});

afterEach(() => vi.useRealTimers());

describe('Sidebar', () => {
    it('marks unfinished conversations only after leaving them and never reveals the text', () => {
        const key = chatDraftKey('a');
        render(<Sidebar onNewChat={vi.fn()} />);
        const row = screen.getByRole('button', { name: 'Fix the build' });
        const start = screen.getByRole('button', { name: 'New chat' });
        act(() => { writeSavedDraft(NEW_CHAT_DRAFT_KEY, 'private notes', true); });
        expect(start).not.toHaveTextContent('Draft');
        act(() => useChatStore.setState({ currentSessionId: 'a' }));
        expect(start).toHaveAccessibleDescription('Draft');
        act(() => { writeSavedDraft(key, 'change the action'); });
        expect(row).not.toHaveTextContent('Draft');
        act(() => useChatStore.setState({ currentSessionId: 'b' }));
        expect(row).toHaveAccessibleDescription('Draft');
        expect(row).toHaveTextContent('Draft');
        expect(document.body).not.toHaveTextContent(/private notes|change the action/);
        act(() => {
            clearSavedDraft(NEW_CHAT_DRAFT_KEY);
            clearSavedDraft(key);
        });
        expect(screen.queryByText('Draft')).toBeNull();
    });

    it('groups chats by recency', () => {
        render(<Sidebar onNewChat={vi.fn()} />);
        const list = screen.getByRole('navigation', { name: 'Recent chats' });
        const headings = within(list).getAllByRole('heading').map((h) => h.textContent);
        expect(headings).toEqual(['Today', 'Yesterday', 'Older']);
        const today = within(list).getByText('Today').closest('section')!;
        expect(within(today).getByText('Fix the build')).toBeInTheDocument();
        expect(within(today).queryByText('Plan the trip')).not.toBeInTheDocument();
    });

    it('filters chats by search', () => {
        render(<Sidebar onNewChat={vi.fn()} />);
        fireEvent.change(screen.getByRole('searchbox', { name: /Search chats/ }), { target: { value: 'trip' } });
        expect(screen.getByRole('button', { name: 'Plan the trip' })).toBeInTheDocument();
        expect(screen.queryByText('Fix the build')).not.toBeInTheDocument();
    });

    it('Connectors opens the connectors settings pane', () => {
        render(<Sidebar onNewChat={vi.fn()} />);
        fireEvent.click(screen.getByRole('button', { name: 'More tools' }));
        fireEvent.click(screen.getByRole('button', { name: 'Connectors' }));
        expect(useChatStore.getState().settingsSection).toBe('connectors');
    });

    it.each([false, true])('shows on Documents that a file is being read (collapsed: %s)', (collapsed) => {
        const doc = { id: 'd', filename: 'survey.pdf', indexing_status: 'indexing' } as Document;
        useChatStore.setState({ sidebarCollapsed: collapsed, documents: [doc] });
        render(<Sidebar onNewChat={vi.fn()} />);
        const reading = screen.getByRole('button', { name: 'Documents (Indexing)' });
        expect(reading.querySelector('[data-eyes="read"]')).toBeInTheDocument();
        act(() => useChatStore.setState({ documents: [{ ...doc, indexing_status: 'complete' }] }));
        expect(screen.getByRole('button', { name: 'Documents' }).querySelector('[data-eyes]')).toBeNull();
        act(() => useChatStore.setState({ sidebarCollapsed: false, documents: [] }));
    });

    it('stops reading a restored folder after its last file settles with Documents closed', async () => {
        vi.useFakeTimers();
        const pending = ['one.pdf', 'two.pdf'].map((filename) =>
            ({ id: filename, filename, indexing_status: 'pending' }) as Document);
        const done = pending.map((doc) => ({ ...doc, indexing_status: 'complete' as const }));
        const totals = { total: 2, total_size_bytes: 20, total_chunks: 2 };
        mockedApi.listDocuments
            .mockResolvedValueOnce({ documents: [done[0], pending[1]], ...totals })
            .mockResolvedValueOnce({ documents: done, ...totals });
        useChatStore.setState({ documents: pending });
        renderHook(useRetryServerWaitingDocs);
        render(<Sidebar onNewChat={vi.fn()} />);
        const tick = () => act(async () => { await vi.advanceTimersByTimeAsync(INDEX_POLL_MS); });
        const reading = () => screen.getByRole('button', { name: 'Documents (Indexing)' }).querySelector('[data-eyes="read"]');
        expect(reading()).toBeInTheDocument();
        await tick();
        expect(reading()).toBeInTheDocument();
        await tick();
        expect(screen.getByRole('button', { name: 'Documents' }).querySelector('[data-eyes]')).toBeNull();
        await tick();
        expect(mockedApi.listDocuments).toHaveBeenCalledTimes(2);
        expect(mockedApi.getDocumentStatus).not.toHaveBeenCalled();
        expect(useChatStore.getState().showDocLibrary).toBe(false);
    });

    it('puts search above New chat, expanded and collapsed', () => {
        const above = (a: HTMLElement, b: HTMLElement) =>
            !!(a.compareDocumentPosition(b) & Node.DOCUMENT_POSITION_FOLLOWING);
        const { unmount } = render(<Sidebar onNewChat={vi.fn()} />);
        expect(above(
            screen.getByRole('searchbox', { name: /Search chats/ }),
            screen.getByRole('button', { name: 'New chat' }),
        )).toBe(true);
        unmount();

        useChatStore.setState({ sidebarCollapsed: true });
        render(<Sidebar onNewChat={vi.fn()} />);
        expect(above(
            screen.getByRole('button', { name: 'Search chats' }),
            screen.getByRole('button', { name: /New chat/ }),
        )).toBe(true);
    });

    it('New chat calls onNewChat', () => {
        const onNewChat = vi.fn();
        render(<Sidebar onNewChat={onNewChat} />);
        fireEvent.click(screen.getByRole('button', { name: 'New chat' }));
        expect(onNewChat).toHaveBeenCalledOnce();
    });

    it('remembers the expanded tools and keeps the everyday actions available either way', () => {
        const first = render(<Sidebar onNewChat={vi.fn()} />);
        const tools = () => screen.getByRole('button', { name: 'More tools' });
        expect(screen.getByRole('button', { name: 'Documents' })).toBeVisible();
        expect(screen.queryByRole('button', { name: 'Skills' })).toBeNull();
        fireEvent.click(tools());
        first.unmount();
        render(<Sidebar onNewChat={vi.fn()} />);
        expect(tools()).toHaveAttribute('aria-expanded', 'true');
        expect(screen.getByRole('button', { name: 'Scheduled' })).toBeVisible();
        expect(screen.getByRole('button', { name: 'Memory' })).toBeVisible();
        fireEvent.click(screen.getByRole('button', { name: /Skills/ }));
        expect(useChatStore.getState().settingsSection).toBe('skills');
        fireEvent.click(tools());
        expect(screen.getByRole('button', { name: 'Skills' })).toHaveAttribute('aria-current', 'page');
        expect(screen.queryByRole('button', { name: 'Scheduled' })).toBeNull();
    });

    it("draws the Skills row's icon in the Abilities hue, not Memory's", () => {
        render(<Sidebar onNewChat={vi.fn()} />);
        fireEvent.click(screen.getByRole('button', { name: 'More tools' }));
        const hue = (name: RegExp) => screen.getByRole('button', { name }).querySelector('[data-hue]')?.getAttribute('data-hue');
        expect(hue(/Skills/)).toBe('rose');
        expect(hue(/Memory/)).toBe('violet');
    });

    it('opens a chat', () => {
        render(<Sidebar onNewChat={vi.fn()} />);
        fireEvent.click(screen.getByRole('button', { name: 'Plan the trip' }));
        expect(useChatStore.getState().currentSessionId).toBe('b');
    });

    it('opening another chat leaves the Memory dashboard', () => {
        useChatStore.setState({ currentSessionId: 'a', showMemoryDashboard: true });
        render(<Sidebar onNewChat={vi.fn()} />);
        fireEvent.click(screen.getByRole('button', { name: 'Plan the trip' }));
        expect(useChatStore.getState().currentSessionId).toBe('b');
        expect(useChatStore.getState().showMemoryDashboard).toBe(false);
    });

    it('marks only Memory as selected while it replaces the chat', () => {
        useChatStore.setState({ currentSessionId: 'a', showMemoryDashboard: true });
        const { container } = render(<Sidebar onNewChat={vi.fn()} />);
        expect(container.querySelectorAll('.sb-row.is-active, .sb-nav-item.is-active')).toHaveLength(1);
        expect(container.querySelectorAll('[aria-current="page"]')).toHaveLength(1);
        expect(container.querySelector('.sb-nav-item.is-active')).toHaveAccessibleName('Memory');
    });

    it.each([
        ['Scheduled', { showSchedules: true }],
        ['Documents', { showDocLibrary: true }],
    ])('marks only %s as selected while it covers the chat', (name, open) => {
        useChatStore.setState({ currentSessionId: 'a', ...open });
        const { container } = render(<Sidebar onNewChat={vi.fn()} />);
        const selected = container.querySelectorAll('.sb-row.is-active, .sb-nav-item.is-active');
        expect(selected).toHaveLength(1);
        expect(selected[0]).toHaveAccessibleName(name);
        expect(container.querySelectorAll('[aria-current="page"]')).toHaveLength(1);
    });

    it('clicking the open chat leaves the Memory dashboard too', () => {
        useChatStore.setState({ currentSessionId: 'a', showMemoryDashboard: true, messages: [] });
        render(<Sidebar onNewChat={vi.fn()} />);
        fireEvent.click(screen.getByRole('button', { name: 'Fix the build' }));
        expect(useChatStore.getState().currentSessionId).toBe('a');
        expect(useChatStore.getState().showMemoryDashboard).toBe(false);
    });

    it('deletes on one click once the Undo hold ends', async () => {
        render(<Sidebar onNewChat={vi.fn()} />);
        fireEvent.click(screen.getByRole('button', { name: 'Delete Tax questions' }));
        expect(mockedApi.deleteSession).not.toHaveBeenCalled();
        act(() => flushUndo());
        await waitFor(() => expect(mockedApi.deleteSession).toHaveBeenCalledExactlyOnceWith('c'));
        await waitFor(() => expect(screen.queryByText('Tax questions')).not.toBeInTheDocument());
    });

    it('shows a chat still holding messages to send, and flags one that failed', () => {
        useChatStore.getState().updateQueue('b', (q) => messageQueue.enqueue(messageQueue.enqueue(q, 'one', 'queued'), 'two', 'queued'));
        useChatStore.getState().updateQueue('c', (q) => messageQueue.enqueue(q, 'bad', 'failed'));
        render(<Sidebar onNewChat={vi.fn()} />);
        expect(screen.getByText('2 to send')).toBeInTheDocument();
        expect(screen.getByText('1 not sent')).toBeInTheDocument();
    });

    it('counts the messages still to send in Arabic', () => {
        useChatStore.setState({ locale: 'ar' });
        useChatStore.getState().updateQueue('b', (q) => messageQueue.enqueue(q, 'one', 'queued'));
        render(<Sidebar onNewChat={vi.fn()} />);
        expect(screen.getByText(/بانتظار الإرسال \(1\)/)).toBeInTheDocument();
    });

    it("keeps the chat's unsent messages while the delete waits, and removes them when it commits", async () => {
        useChatStore.getState().updateQueue('c', (q) => messageQueue.enqueue(messageQueue.enqueue(q, 'one', 'queued'), 'two', 'failed'));
        render(<Sidebar onNewChat={vi.fn()} />);
        fireEvent.click(screen.getByRole('button', { name: 'Delete Tax questions' }));
        expect(useChatStore.getState().messageQueues.c.map((m) => m.text)).toEqual(['one', 'two']);
        act(() => flushUndo());
        await waitFor(() => expect(mockedApi.deleteSession).toHaveBeenCalledExactlyOnceWith('c'));
        await waitFor(() => expect(useChatStore.getState().messageQueues.c).toBeUndefined());
    });

    it('keeps the unsent messages when the delete fails', async () => {
        mockedApi.deleteSession.mockRejectedValue(new Error('Database is locked'));
        vi.spyOn(console, 'error').mockImplementation(() => {});
        useChatStore.getState().updateQueue('c', (q) => messageQueue.enqueue(q, 'keep me', 'queued'));
        render(<Sidebar onNewChat={vi.fn()} />);
        fireEvent.click(screen.getByRole('button', { name: 'Delete Tax questions' }));
        act(() => flushUndo());
        expect(await screen.findByRole('alert')).toHaveTextContent('Database is locked');
        expect(useChatStore.getState().messageQueues.c.map((m) => m.text)).toEqual(['keep me']);
    });

    it('keeps the chat and says why when delete fails', async () => {
        mockedApi.deleteSession.mockRejectedValue(new Error('Database is locked'));
        vi.spyOn(console, 'error').mockImplementation(() => {});
        render(<Sidebar onNewChat={vi.fn()} />);
        fireEvent.click(screen.getByRole('button', { name: 'Delete Tax questions' }));
        act(() => flushUndo());
        expect(await screen.findByRole('alert')).toHaveTextContent('Database is locked');
        expect(screen.getByText('Tax questions')).toBeInTheDocument();
    });

    it('shows where the model runs, and opens its live status', async () => {
        mockedApi.getLocalModelStatus.mockReturnValue(new Promise(() => {}));
        render(<Sidebar onNewChat={vi.fn()} />);
        const location = screen.getByRole('button', { name: /^Local · Gemma-4-E4B-it-GGUF/ });
        fireEvent.click(location);
        expect(await screen.findByRole('dialog', { name: 'Model status' })).toBeInTheDocument();
    });

    it('shows a cloud location for a cloud model', () => {
        useModelStore.setState({
            active: { provider: 'fireworks', model: 'fireworks.accounts/fireworks/models/kimi-k2', label: 'Kimi', remote: true, is_default: false, provider_name: 'Fireworks AI' },
        });
        render(<Sidebar onNewChat={vi.fn()} />);
        expect(screen.getByRole('button', { name: 'Fireworks AI · kimi-k2' })).toBeInTheDocument();
    });

    it('does not claim Local when the backend cannot tell where chat runs', () => {
        useChatStore.setState({ sessions: SESSIONS.map((s) => ({ ...s, inference_remote: null })) });
        render(<Sidebar onNewChat={vi.fn()} />);
        const location = screen.getByRole('button', { name: /^Gemma-4-E4B-it-GGUF/ });
        expect(location.textContent).not.toMatch(/local/i);
    });

    it('shows the cloud provider the backend reports', () => {
        useChatStore.setState({
            sessions: SESSIONS.map((s) => ({ ...s, inference_remote: true, inference_provider_name: 'Fireworks AI' })),
        });
        render(<Sidebar onNewChat={vi.fn()} />);
        expect(screen.getByRole('button', { name: 'Fireworks AI · Gemma-4-E4B-it-GGUF' })).toBeInTheDocument();
    });
});

describe('Sidebar width', () => {
    beforeEach(() => localStorage.removeItem('gaia-chat-sidebar-width'));

    const handle = () => screen.getByRole('separator', { name: 'Resize sidebar' });
    const width = () => screen.getByRole('complementary', { name: 'Chats' }).style.width;

    it('resizes from the keyboard and remembers the width', () => {
        const { unmount } = render(<Sidebar onNewChat={vi.fn()} />);
        expect(handle()).toHaveAttribute('aria-valuenow', '260');
        fireEvent.keyDown(handle(), { key: 'ArrowRight' });
        expect(width()).toBe('276px');
        fireEvent.keyDown(handle(), { key: 'End' });
        expect(handle()).toHaveAttribute('aria-valuenow', '420');
        unmount();
        render(<Sidebar onNewChat={vi.fn()} />);
        expect(width()).toBe('420px');
    });

    it('double-click resets to the default width', () => {
        localStorage.setItem('gaia-chat-sidebar-width', '380');
        render(<Sidebar onNewChat={vi.fn()} />);
        expect(width()).toBe('380px');
        fireEvent.doubleClick(handle());
        expect(width()).toBe('260px');
    });

    it('dragging narrow collapses the sidebar to its rail', () => {
        render(<Sidebar onNewChat={vi.fn()} />);
        fireEvent.pointerDown(handle(), { button: 0, clientX: 260, pointerId: 1 });
        fireEvent.pointerMove(handle(), { clientX: 100, pointerId: 1 });
        fireEvent.pointerUp(handle(), { clientX: 100, pointerId: 1 });
        expect(useChatStore.getState().sidebarCollapsed).toBe(true);
    });

    it('dragging resizes within the limits', () => {
        render(<Sidebar onNewChat={vi.fn()} />);
        fireEvent.pointerDown(handle(), { button: 0, clientX: 260, pointerId: 1 });
        fireEvent.pointerMove(handle(), { clientX: 900, pointerId: 1 });
        fireEvent.pointerUp(handle(), { clientX: 900, pointerId: 1 });
        expect(width()).toBe('420px');
        expect(localStorage.getItem('gaia-chat-sidebar-width')).toBe('420');
    });

    it('keeps the GAIA icon when collapsed, with no handle', () => {
        useChatStore.setState({ sidebarCollapsed: true });
        const { container } = render(<Sidebar onNewChat={vi.fn()} />);
        expect(container.querySelector('.sb-brand img')).not.toBeNull();
        expect(screen.queryByText('GAIA')).not.toBeInTheDocument();
        expect(screen.queryByRole('separator', { name: 'Resize sidebar' })).not.toBeInTheDocument();
    });
});

describe('Sidebar phone button', () => {
    afterEach(() => useDeviceStore.setState({ available: null, status: null }));

    const listening = (on: boolean) =>
        useDeviceStore.setState({ available: true, status: { listening: on } as never });
    const phone = (container: HTMLElement) => container.querySelectorAll('.sb-bottom-actions .lucide-smartphone');

    it.each([
        ['neither on', false, false, 'Mobile access', false],
        ['tunnel only', true, false, 'Mobile access is on', true],
        ['devices only', false, true, 'Paired devices can connect', true],
        ['both on', true, true, 'Mobile access is on, and paired devices can connect', true],
    ])('%s: one button, labelled and lit to match', (_n, tunnel, devices, label, active) => {
        listening(devices);
        const { container } = render(<Sidebar onNewChat={vi.fn()} onMobileAccess={vi.fn()} tunnelActive={tunnel} />);
        expect(phone(container)).toHaveLength(1);
        const button = screen.getByRole('button', { name: label });
        expect(button).toHaveAttribute('title', label);
        expect(button.classList.contains('is-active')).toBe(active);
    });

    it('opens the Mobile access modal when there is one', () => {
        listening(true);
        const open = vi.fn();
        render(<Sidebar onNewChat={vi.fn()} onMobileAccess={open} />);
        fireEvent.click(screen.getByRole('button', { name: 'Paired devices can connect' }));
        expect(open).toHaveBeenCalledOnce();
        expect(useChatStore.getState().settingsSection).toBeNull();
    });

    it('in a narrow layout with devices listening, opens Phones and tablets settings', () => {
        listening(true);
        render(<Sidebar onNewChat={vi.fn()} />);
        fireEvent.click(screen.getByRole('button', { name: 'Paired devices can connect' }));
        expect(useChatStore.getState().settingsSection).toBe('devices');
    });

    it('is absent in a narrow layout with nothing listening', () => {
        const { container } = render(<Sidebar onNewChat={vi.fn()} />);
        expect(phone(container)).toHaveLength(0);
    });
});
