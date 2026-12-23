// Copyright(C) 2026 Advanced Micro Devices, Inc. All rights reserved.
// SPDX-License-Identifier: MIT

import { act, fireEvent, render, screen } from '@testing-library/react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import * as api from '../../services/api';
import { SaveAllLogs } from '../LogsDialog';

vi.mock('../../services/api', async (importOriginal) => {
    const actual = await importOriginal<typeof import('../../services/api')>();
    return { ...actual, createSetupReport: vi.fn(), fetchSetupReport: vi.fn() };
});
const mocked = vi.mocked(api);

type Done = (e: { filename: string; state: string; path: string | null }) => void;

describe('Save all logs says where the file went', () => {
    beforeEach(() => {
        vi.clearAllMocks();
        mocked.createSetupReport.mockResolvedValue({
            name: 'diagnostics-1.tgz', path: '/Users/me/.gaia/diagnostics-1.tgz', size_bytes: 451,
        } as never);
        mocked.fetchSetupReport.mockResolvedValue(new Blob(['x']));
        URL.createObjectURL = vi.fn(() => 'blob:x');
        URL.revokeObjectURL = vi.fn();
        vi.spyOn(HTMLAnchorElement.prototype, 'click').mockImplementation(() => {});
    });
    afterEach(() => {
        vi.restoreAllMocks();
        delete window.gaiaAPI;
    });

    async function saveAll() {
        render(<SaveAllLogs />);
        await act(async () => { fireEvent.click(screen.getByRole('button', { name: 'Save all logs' })); });
    }
    function watch(): () => Done {
        let done: Done = () => {};
        window.gaiaAPI = { downloads: { onDone: (cb: Done) => { done = cb; return () => {}; } } } as never;
        return () => done;
    }

    it('in the browser, names the file the browser downloaded', async () => {
        await saveAll();
        expect(await screen.findByRole('status')).toHaveTextContent(/^Downloaded .*diagnostics-1\.tgz.* Your browser saved it where it keeps downloads\.$/);
    });

    it('in the desktop app, shows the path the user chose once it completes', async () => {
        const done = watch();
        await saveAll();
        expect(screen.queryByRole('status')).toBeNull();
        await act(async () => { done()({ filename: 'diagnostics-1.tgz', state: 'completed', path: '/Users/me/Desktop/d.tgz' }); });
        const line = await screen.findByRole('status');
        expect(line).toHaveTextContent('Saved to');
        expect(line.textContent).toContain('/Users/me/Desktop/d.tgz');
        expect(line.textContent).not.toContain('.gaia');
    });

    it('in the desktop app, shows nothing when the user cancels', async () => {
        const done = watch();
        await saveAll();
        await act(async () => { done()({ filename: 'diagnostics-1.tgz', state: 'cancelled', path: null }); });
        expect(screen.queryByRole('status')).toBeNull();
        expect(screen.queryByRole('alert')).toBeNull();
    });

    it('in the desktop app, says the save failed', async () => {
        const done = watch();
        await saveAll();
        await act(async () => { done()({ filename: 'diagnostics-1.tgz', state: 'interrupted', path: null }); });
        expect(await screen.findByRole('alert')).toHaveTextContent("Couldn't save the logs.");
    });
});
