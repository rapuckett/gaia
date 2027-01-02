// Copyright(C) 2026 Advanced Micro Devices, Inc. All rights reserved.
// SPDX-License-Identifier: MIT

/** The undo confirm, conflict, done and failure states under an answer. */

import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import userEvent from '@testing-library/user-event';
import { fireEvent, render, screen, waitFor, within } from '@testing-library/react';
import { TurnChanges, breakAtSeparators } from '../TurnChanges';
import { resetTurnChangesCache } from '../../hooks/useTurnChanges';
import { tEn } from '../../i18n/translator';
import * as api from '../../services/api';
import type { TurnChanges as Turn } from '../../types/changes';

const files = (n: number, change: 'edited' | 'created' | 'deleted' = 'edited') =>
    Array.from({ length: n }, (_, i) => ({ path: `/work/${change}-${i}.txt`, change, tool: null }));

const turn = (list = files(2)): Turn => ({
    turn_id: 't1', session_id: 's1', message_id: 7,
    started_at: '2026-10-16T00:00:00+00:00', finished_at: '2026-10-16T00:00:05+00:00', restored_at: null,
    files: list, untracked: [], incomplete: false,
});

const openConfirm = async () => {
    fireEvent.click(await screen.findByRole('button', { name: new RegExp(tEn('mobileApp.changes.undo')) }));
    return screen.findByRole('dialog');
};

beforeEach(() => resetTurnChangesCache());
afterEach(() => vi.restoreAllMocks());

describe('undo confirm', () => {
    it('follows a name two files share with the folder that tells them apart, also in the conflict list', async () => {
        const twins = [
            { path: '/work/2025/summary.md', change: 'edited' as const, tool: null },
            { path: '/work/2026/summary.md', change: 'created' as const, tool: null },
            { path: '/work/notes.md', change: 'edited' as const, tool: null },
        ];
        vi.spyOn(api, 'listTurnChanges').mockResolvedValue({ turns: [turn(twins)] });
        vi.spyOn(api, 'undoTurn').mockRejectedValue(new api.ApiError('changed', 409, 'changed', 'conflict', [], { status: 'conflict', conflicts: [{ path: '/work/2026/summary.md' }] }));
        render(<TurnChanges sessionId="s1" messageId={7} />);
        const dialog = await openConfirm();
        const rows = () => within(screen.getByRole('dialog')).getAllByRole('listitem').map((li) => li.textContent);
        expect(rows()).toEqual(['summary.md· 2025', 'notes.md', 'summary.md· 2026']);
        fireEvent.click(within(dialog).getByRole('button', { name: 'Put back 3 files' }));
        await screen.findByRole('button', { name: tEn('turnUndo.putBackAnyway') });
        expect(rows()).toEqual(['summary.md· 2026']);
    });

    it('gives Cancel the focus and never makes the destructive button the default', async () => {
        vi.spyOn(api, 'listTurnChanges').mockResolvedValue({ turns: [turn()] });
        const undo = vi.spyOn(api, 'undoTurn');
        render(<TurnChanges sessionId="s1" messageId={7} />);
        const dialog = await openConfirm();
        const cancel = within(dialog).getByRole('button', { name: tEn('mobileApp.changes.cancel') });
        const putBack = within(dialog).getByRole('button', { name: 'Put back 2 files' });
        expect(cancel).toHaveFocus();
        expect(putBack).not.toHaveFocus();
        expect(putBack).toHaveClass('btn-danger');
        expect(putBack).not.toHaveClass('btn-primary');
        // Esc cancels; nothing runs.
        fireEvent.keyDown(document, { key: 'Escape' });
        await waitFor(() => expect(screen.queryByRole('dialog')).not.toBeInTheDocument());
        expect(undo).not.toHaveBeenCalled();
    });

    it('Enter on the dialog as it opens cancels, because Cancel has the focus', async () => {
        vi.spyOn(api, 'listTurnChanges').mockResolvedValue({ turns: [turn()] });
        const undo = vi.spyOn(api, 'undoTurn');
        render(<TurnChanges sessionId="s1" messageId={7} />);
        const dialog = await openConfirm();
        expect(within(dialog).getByRole('button', { name: tEn('mobileApp.changes.cancel') })).toHaveFocus();
        await userEvent.keyboard('{Enter}');
        expect(screen.queryByRole('dialog')).not.toBeInTheDocument();
        expect(undo).not.toHaveBeenCalled();
    });

    it('offers no second Undo once the turn is undone', async () => {
        vi.spyOn(api, 'listTurnChanges').mockResolvedValue({ turns: [turn()] });
        vi.spyOn(api, 'undoTurn').mockResolvedValue({ turn_id: 't1', restored: ['/work/edited-0.txt', '/work/edited-1.txt'], removed: [], kept_folders: [], untracked: [], incomplete: false });
        render(<TurnChanges sessionId="s1" messageId={7} />);
        const dialog = await openConfirm();
        fireEvent.click(within(dialog).getByRole('button', { name: 'Put back 2 files' }));
        await screen.findByRole('status');
        expect(screen.queryByRole('button', { name: new RegExp(tEn('mobileApp.changes.undo')) })).not.toBeInTheDocument();
    });

    it('groups the files, cuts names in the middle and caps each group at five', async () => {
        const list = [...files(7, 'edited'), ...files(1, 'created'), ...files(1, 'deleted')];
        vi.spyOn(api, 'listTurnChanges').mockResolvedValue({ turns: [turn(list)] });
        render(<TurnChanges sessionId="s1" messageId={7} />);
        const dialog = await openConfirm();
        const headings = within(dialog).getAllByRole('heading', { level: 4 }).map((h) => h.textContent);
        expect(headings).toEqual(['Restore earlier version', 'Delete files GAIA created', 'Bring back deleted files']);
        expect(within(dialog).getByRole('button', { name: '+2 more' })).toBeInTheDocument();
        expect(within(dialog).getByRole('button', { name: 'Put back 9 files' })).toBeInTheDocument();
        const names = dialog.querySelectorAll('.undo-confirm-name');
        expect(names).toHaveLength(5 + 1 + 1);
        expect(names[0]).toHaveAttribute('title', '/work/edited-0.txt');
        expect(names[0]).toHaveAttribute('aria-label', '/work/edited-0.txt');
        expect(names[0].querySelector('[data-cut="name"]') ?? names[0]).toHaveAttribute('data-cut', 'name');
    });

    it('omits an empty group', async () => {
        vi.spyOn(api, 'listTurnChanges').mockResolvedValue({ turns: [turn(files(1, 'created'))] });
        render(<TurnChanges sessionId="s1" messageId={7} />);
        const dialog = await openConfirm();
        expect(within(dialog).getAllByRole('heading', { level: 4 }).map((h) => h.textContent)).toEqual(['Delete files GAIA created']);
        expect(within(dialog).getByRole('button', { name: 'Put back 1 file' })).toBeInTheDocument();
    });

    it('"+N more" opens Review changes', async () => {
        vi.spyOn(api, 'listTurnChanges').mockResolvedValue({ turns: [turn(files(6))] });
        vi.spyOn(api, 'getTurnDiff').mockResolvedValue({ turn_id: 't1', files: [] } as never);
        render(<TurnChanges sessionId="s1" messageId={7} />);
        const dialog = await openConfirm();
        fireEvent.click(within(dialog).getByRole('button', { name: '+1 more' }));
        expect(await screen.findByRole('dialog', { name: /./ })).toBeInTheDocument();
        expect(screen.queryByRole('button', { name: 'Put back 6 files' })).not.toBeInTheDocument();
    });
});

describe('undo outcomes', () => {
    it('adds the done line up to every file in the turn', async () => {
        const list = [...files(1, 'edited'), ...files(1, 'created'), ...files(2, 'deleted')];
        vi.spyOn(api, 'listTurnChanges').mockResolvedValue({ turns: [turn(list)] });
        vi.spyOn(api, 'undoTurn').mockResolvedValue({
            turn_id: 't1',
            restored: ['/work/edited-0.txt', '/work/deleted-0.txt', '/work/deleted-1.txt'],
            brought_back: ['/work/deleted-0.txt', '/work/deleted-1.txt'],
            removed: ['/work/created-0.txt'],
            kept_folders: [], untracked: [], incomplete: false,
        });
        render(<TurnChanges sessionId="s1" messageId={7} />);
        const dialog = await openConfirm();
        fireEvent.click(within(dialog).getByRole('button', { name: 'Put back 4 files' }));
        const status = await screen.findByRole('status');
        expect(status).toHaveTextContent('Put back 4 files: 1 restored, 1 deleted, 2 brought back.');
        const [a, b, c] = (status.textContent ?? '').match(/\d+(?= (?:restored|deleted|brought back))/g)!.map(Number);
        expect(a + b + c).toBe(list.length);
    });

    it('a partial undo never says Nothing changed, and lists what was left', async () => {
        vi.spyOn(api, 'listTurnChanges').mockResolvedValue({ turns: [turn(files(3))] });
        vi.spyOn(api, 'undoTurn').mockRejectedValue(new api.ApiError(
            'x', 409, 'Putting the files back also failed for /work/edited-2.txt', 'undo_partial', [],
            { status: 'undo_partial', put_back: 1, total: 3, not_changed: ['/work/edited-1.txt', '/work/edited-2.txt'] },
        ));
        render(<TurnChanges sessionId="s1" messageId={7} />);
        const dialog = await openConfirm();
        fireEvent.click(within(dialog).getByRole('button', { name: 'Put back 3 files' }));
        const alert = await screen.findByRole('alert');
        expect(alert).toHaveTextContent("GAIA put back 1 of 3 files. These weren't changed:");
        expect(alert).not.toHaveTextContent('Nothing changed');
        expect(alert.querySelectorAll('.undo-confirm-name')).toHaveLength(2);
    });

    it('says Nothing changed when nothing did, with the reason and closed Details', async () => {
        vi.spyOn(api, 'listTurnChanges').mockResolvedValue({ turns: [turn(files(2))] });
        vi.spyOn(api, 'undoTurn').mockRejectedValue(new api.ApiError(
            'x', 409, 'Undo failed on /work/edited-0.txt: [WinError 32] The process cannot access the file because it is being used by another process.', null,
        ));
        render(<TurnChanges sessionId="s1" messageId={7} />);
        const dialog = await openConfirm();
        fireEvent.click(within(dialog).getByRole('button', { name: 'Put back 2 files' }));
        const alert = await screen.findByRole('alert');
        expect(alert).toHaveTextContent("GAIA couldn't undo this turn. Nothing changed.");
        expect(alert).toHaveTextContent('A file is open in another app.');
        expect(alert).toHaveClass('is-error');
        const details = alert.querySelector('details') as HTMLDetailsElement;
        expect(details).not.toHaveAttribute('open');
        expect(within(details).getByRole('button', { name: tEn('logs.copy') })).toBeInTheDocument();
    });

    it("keeps the PC's sentence when it doesn't know a chosen original", async () => {
        vi.spyOn(api, 'listTurnChanges').mockResolvedValue({ turns: [turn(files(2))] });
        const message = 'A selected file is not in this turn. Nothing was restored.';
        vi.spyOn(globalThis, 'fetch').mockResolvedValue(new Response(
            JSON.stringify({ detail: { status: 'undo_unknown_original', message } }),
            { status: 409, headers: { 'Content-Type': 'application/json' } },
        ));
        render(<TurnChanges sessionId="s1" messageId={7} />);
        const dialog = await openConfirm();
        fireEvent.click(within(dialog).getByRole('button', { name: 'Put back 2 files' }));
        const alert = await screen.findByRole('alert');
        expect(alert).toHaveTextContent("GAIA couldn't undo this turn. Nothing changed.");
        expect(alert).toHaveTextContent(message);
        expect(alert).not.toHaveTextContent('undo_unknown_original');
    });

    it('does not claim Nothing changed when the request itself broke', async () => {
        vi.spyOn(api, 'listTurnChanges').mockResolvedValue({ turns: [turn(files(2))] });
        vi.spyOn(api, 'undoTurn').mockRejectedValue(new TypeError('Failed to fetch'));
        render(<TurnChanges sessionId="s1" messageId={7} />);
        const dialog = await openConfirm();
        fireEvent.click(within(dialog).getByRole('button', { name: 'Put back 2 files' }));
        expect(await screen.findByRole('alert')).not.toHaveTextContent('Nothing changed');
    });
});

describe('Details paths', () => {
    it('break only after a separator', () => {
        const { container } = render(<p>{breakAtSeparators('C:\\Users\\me\\work\\a-very-long-name.txt and /tmp/x/y.txt')}</p>);
        const wbrs = container.querySelectorAll('wbr');
        // C:\ | Users\ | me\ | work\ | a-very-long-name.txt and / | tmp/ | x/ | y.txt
        expect(wbrs).toHaveLength(7);
        for (const wbr of wbrs) expect(wbr.previousSibling?.textContent).toMatch(/[\\/]$/);
        expect(container.textContent).toBe('C:\\Users\\me\\work\\a-very-long-name.txt and /tmp/x/y.txt');
    });

    it('is not allowed to break anywhere else by its style', () => {
        const css = readFileSync(join(process.cwd(), 'src/components/TurnChanges.css'), 'utf8');
        const rule = /\.turn-changes-details \.turn-changes-detail \{([^}]*)\}/.exec(css)![1];
        expect(rule).toMatch(/overflow-wrap:\s*normal/);
        expect(rule).not.toMatch(/anywhere|break-all|break-word/);
    });
});
