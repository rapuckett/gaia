// Copyright(C) 2026 Advanced Micro Devices, Inc. All rights reserved.
// SPDX-License-Identifier: MIT

import { act, fireEvent, render, screen, waitFor } from '@testing-library/react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import * as api from '../../services/api';
import { useChatStore } from '../../stores/chatStore';
import { useLogsStore, type LogSource } from '../../stores/logsStore';
import type { LogReadResponse, LogSourcesResponse } from '../../types/api.gen';
import { LogsDialog } from '../LogsDialog';

vi.mock('../../services/api', async (importOriginal) => {
    const actual = await importOriginal<typeof import('../../services/api')>();
    return { ...actual, getLog: vi.fn(), getLogSources: vi.fn(), createSetupReport: vi.fn(), fetchSetupReport: vi.fn() };
});
const mocked = vi.mocked(api);

const LOG_PATH = 'C:\\Users\\me\\.gaia\\lemonade\\lemond.log';

function serverRead(over: Partial<LogReadResponse> = {}): LogReadResponse {
    return {
        owner: 'gaia',
        base_url: 'http://127.0.0.1:56150/api/v1',
        source: 'file',
        available: true,
        lines: [
            { text: '2026-11-04 10:00:00.000 [Info] (main) Starting Lemonade Server...', severity: 'info', tag: 'main' },
            { text: '2026-11-04 10:00:01.000 [Error] (FLM) npu device busy', severity: 'error', tag: 'FLM' },
        ],
        cursor: '120',
        reset: false,
        dropped: 0,
        log_path: LOG_PATH,
        server_answering: true,
        reason: null,
        detail: null,
        ...over,
    };
}

const SOURCES: LogSourcesResponse = {
    sources: [
        { id: 'model_server', files: [] },
        { id: 'gaia', files: [{ name: 'gaia.log', path: 'C:\\Users\\me\\.gaia\\gaia.log', size_bytes: 9_700_000, modified: 1 }] },
        { id: 'service', files: [] },
        {
            id: 'agent',
            files: [
                { name: 'gaia-agent.log', path: 'C:\\Users\\me\\.gaia\\logs\\gaia-agent.log', size_bytes: 2048, modified: 1 },
                { name: 'gaia/sidecar-54747.log', path: 'C:\\Users\\me\\.gaia\\agents\\gaia\\logs\\sidecar-54747.log', size_bytes: 512, modified: 2 },
            ],
        },
        { id: 'desktop', files: [] },
        { id: 'other', files: [] },
    ],
};

async function openLogs(source?: LogSource) {
    render(<LogsDialog />);
    await act(async () => { useLogsStore.getState().show(source); });
}

describe('Save to file says what happened', () => {
    beforeEach(() => {
        vi.clearAllMocks();
        mocked.getLog.mockResolvedValue(serverRead());
        mocked.getLogSources.mockResolvedValue(SOURCES);
        URL.createObjectURL = vi.fn(() => 'blob:x');
        URL.revokeObjectURL = vi.fn();
        vi.spyOn(HTMLAnchorElement.prototype, 'click').mockImplementation(() => {});
    });
    afterEach(() => {
        vi.restoreAllMocks();
        delete window.gaiaAPI;
        act(() => { useLogsStore.setState({ open: false, source: 'model_server' }); });
    });

    async function save() {
        await openLogs();
        await screen.findByText(/npu device busy/);
        await act(async () => { fireEvent.click(screen.getByRole('button', { name: 'Save to file' })); });
    }

    it('in the browser, names the file that downloaded', async () => {
        await save();
        expect(await screen.findByRole('status')).toHaveTextContent(/^Downloaded .*gaia-model-server-log-.*\.txt.* Your browser saved it where it keeps downloads\.$/);
    });

    it('in the desktop app, names the folder once the save finishes', async () => {
        let done: (e: { filename: string; state: string; path: string | null }) => void = () => {};
        window.gaiaAPI = { downloads: { onDone: (cb: typeof done) => { done = cb; return () => {}; } } } as never;
        await save();
        expect(screen.queryByRole('status')).toBeNull();
        const filename = (HTMLAnchorElement.prototype.click as unknown as { mock: { contexts: HTMLAnchorElement[] } }).mock.contexts[0].download;
        await act(async () => { done({ filename, state: 'completed', path: 'C:\\Users\\me\\Downloads\\x.txt' }); });
        expect(await screen.findByRole('status')).toHaveTextContent('Saved to');
        expect(screen.getByRole('status').textContent).toContain('C:\\Users\\me\\Downloads\\x.txt');
    });

    it('in the desktop app, says nothing when the user cancels the dialog', async () => {
        let done: (e: { filename: string; state: string; path: string | null }) => void = () => {};
        window.gaiaAPI = { downloads: { onDone: (cb: typeof done) => { done = cb; return () => {}; } } } as never;
        await save();
        const filename = (HTMLAnchorElement.prototype.click as unknown as { mock: { contexts: HTMLAnchorElement[] } }).mock.contexts[0].download;
        await act(async () => { done({ filename, state: 'cancelled', path: null }); });
        expect(screen.queryByRole('status')).toBeNull();
        expect(screen.queryByRole('alert')).toBeNull();
    });

    it('says the save failed, and Copy stays', async () => {
        let done: (e: { filename: string; state: string; path: string | null }) => void = () => {};
        window.gaiaAPI = { downloads: { onDone: (cb: typeof done) => { done = cb; return () => {}; } } } as never;
        await save();
        const filename = (HTMLAnchorElement.prototype.click as unknown as { mock: { contexts: HTMLAnchorElement[] } }).mock.contexts[0].download;
        await act(async () => { done({ filename, state: 'interrupted', path: null }); });
        expect(await screen.findByRole('alert')).toHaveTextContent("Couldn't save the logs. Try again, or copy them instead.");
        expect(screen.getByRole('button', { name: 'Copy' })).toBeInTheDocument();
    });

    it('says the save failed when the file cannot be made', async () => {
        URL.createObjectURL = vi.fn(() => { throw new Error('no'); });
        await save();
        expect(await screen.findByRole('alert')).toHaveTextContent("Couldn't save the logs.");
    });
});
