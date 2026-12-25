// Copyright(C) 2026 Advanced Micro Devices, Inc. All rights reserved.
// SPDX-License-Identifier: MIT

/** Silent taps, batch 2: a schedule that runs, a preview that fails, a search with no words. */

import { fireEvent, render, screen, waitFor } from '@testing-library/react';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import { FileBrowser } from '../FileBrowser';
import { ScheduleManager } from '../ScheduleManager';
import { useChatStore } from '../../stores/chatStore';
import { useScheduleStore } from '../../stores/scheduleStore';
import * as api from '../../services/api';
import * as scheduleApi from '../../services/scheduleApi';
import type { Schedule } from '../../types';

vi.mock('../../services/api');
vi.mock('../../services/scheduleApi');

const mockedApi = vi.mocked(api);

const running: Schedule = {
    id: 's1', name: 'news', interval_seconds: 3600, description: 'Every hour',
    description_parts: { kind: 'every', count: 1, unit: 'hour', days: null, time: null, start_hour: null, end_hour: null },
    prompt: 'summarize the news', status: 'active', created_at: null, last_run_at: null, next_run_at: null,
    last_result: null, run_count: 0, error_count: 0, session_id: null, schedule_config: null, last_error: null, running: true,
};

describe('Edit on a schedule that is running', () => {
    beforeEach(() => {
        vi.clearAllMocks();
        useChatStore.setState({ showSchedules: true });
        useScheduleStore.setState({ schedules: [running], loading: false, error: null, actionError: null, loadSchedules: vi.fn(async () => {}), loadAutomations: vi.fn(async () => {}) });
    });

    it('stays tappable, says when it can be edited, and opens no form', () => {
        render(<ScheduleManager />);
        const edit = screen.getByRole('button', { name: /^Edit$/ });
        expect(edit).not.toBeDisabled();
        expect(edit).toHaveAttribute('aria-disabled', 'true');
        fireEvent.click(edit);
        expect(screen.getByText('You can edit this schedule when this run ends.')).toBeInTheDocument();
        expect(screen.queryByRole('heading', { name: /Editing/ })).toBeNull();
    });
});

describe('FileBrowser', () => {
    beforeEach(() => {
        vi.clearAllMocks();
        mockedApi.browseFiles.mockResolvedValue({
            current_path: '/home/user/docs', parent_path: '/home/user', quick_links: [],
            entries: [{ name: 'a.txt', path: '/home/user/docs/a.txt', type: 'file', size: 3, extension: '.txt', modified: '' }],
        });
        useChatStore.setState({ currentSessionId: 'session-1', sessions: [], showFileBrowser: true });
    });

    it('a failed preview shows a line and Retry in the pane, never an empty pane', async () => {
        mockedApi.previewFile.mockRejectedValueOnce(new Error('boom'));
        render(<FileBrowser onStartChat={vi.fn()} />);
        const row = (await screen.findByText('a.txt')).closest('.fb-entry') as HTMLElement;
        fireEvent.click(row.querySelector('.fb-entry-preview-btn')!);
        const pane = await waitFor(() => {
            const el = document.querySelector('.fb-preview.is-failed') as HTMLElement;
            expect(el).not.toBeNull();
            return el;
        });
        expect(pane).toHaveTextContent("GAIA couldn't show this file.");

        mockedApi.previewFile.mockResolvedValueOnce({
            path: '/home/user/docs/a.txt', name: 'a.txt', size: 3, size_display: '3 B', extension: '.txt', modified: '',
            is_text: true, preview_lines: ['hey'], total_lines: 1, columns: null, row_count: null,
        });
        fireEvent.click(screen.getByRole('button', { name: 'Retry' }));
        expect(await screen.findByText('hey')).toBeInTheDocument();
        expect(document.querySelector('.fb-preview.is-failed')).toBeNull();
    });

    it('Search with an empty box focuses the box and sends nothing', async () => {
        render(<FileBrowser onStartChat={vi.fn()} />);
        await screen.findByText('a.txt');
        const input = document.querySelector('.fb-search-input') as HTMLInputElement;
        const search = document.querySelector('.fb-search-btn') as HTMLButtonElement;
        expect(search).not.toBeDisabled();
        expect(search).toHaveAttribute('aria-disabled', 'true');
        fireEvent.click(search);
        expect(input).toHaveFocus();
        expect(mockedApi.searchFiles).not.toHaveBeenCalled();
    });
});
