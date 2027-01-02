// Copyright(C) 2025-2026 Advanced Micro Devices, Inc. All rights reserved.
// SPDX-License-Identifier: MIT

/** Changes (#5278): totals, review, Undo all and git, with nothing run unconfirmed. */

import { act, fireEvent, render, screen, waitFor, within } from '@testing-library/react';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import { ChangesSection, totalText, useChanges } from '../ChangesSection';
import { isolate, ref, stripIsolates } from '../../../i18n/registry';
import { translator } from '../../../i18n/translator';
import { tEn } from '../../../i18n/useT';
import { useChatStore } from '../../../stores/chatStore';
import type { ChatFileChange, GitRepo, SessionChanges } from '../../../types/sessionPanel';
import { undoneText } from '../../../utils/undoneText';
import { untrackedWarning } from '../../../utils/untrackedWork';
import { readsAs } from '../../../test/readsAs';
import { NO_CHANGES, resetPanelState, SID, stubPanelApi } from './testUtils';

import { announce } from '../../../test/announcerMock';
vi.mock('../../../components/LiveAnnouncer', () => import('../../../test/announcerMock'));
vi.mock('../../../services/api');

let mocked: ReturnType<typeof stubPanelApi>;

function file(over: Partial<ChatFileChange>): ChatFileChange {
    return {
        path: 'C:\\repo\\app.py',
        change: 'edited',
        unified: '--- a/app.py\n+++ b/app.py\n@@ -1 +1 @@\n-x = 1\n+x = 2\n',
        binary: false,
        too_large: false,
        truncated: false,
        additions: 1,
        deletions: 1,
        before_size: 6,
        after_size: 6,
        message_ids: [2, 4],
        changed_since: null,
        ...over,
    };
}

const CHANGES: SessionChanges = {
    files: [
        file({}),
        file({ path: 'C:\\repo\\util.py', change: 'created', additions: 12, deletions: 0, message_ids: [4] }),
        file({ path: 'C:\\repo\\old.txt', change: 'deleted', additions: 0, deletions: 3, message_ids: [2] }),
    ],
    totals: { files: 3, additions: 13, deletions: 4, uncounted: 0 },
    turns: 2,
    pending: false,
    untracked: [],
    incomplete: false,
};

const REPO: GitRepo = {
    root: 'C:\\repo',
    branch: 'feature/totals',
    remote: 'origin',
    default_branch: 'main',
    gh: true,
    files: ['app.py', 'util.py', 'old.txt'],
    uncommitted: ['app.py', 'util.py', 'old.txt'],
    ignored: [],
    draft: { title: 'Add a helper for the totals', body: 'Files:\n- app.py\n- util.py\n- old.txt' },
    pr_blocked: null,
};

const escapeRe = (text: string) => text.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');

function conflictError(detail: string) {
    // The real ApiError is mocked away; the section only reads these fields.
    return Object.assign(new Error(detail), { detail, reason: 'conflict', httpStatus: 409 });
}

beforeEach(() => {

    announce.mockClear();
    vi.clearAllMocks();
    mocked = stubPanelApi();
    resetPanelState();
    mocked.getSessionChanges.mockResolvedValue(CHANGES);
});

function Section({ busy, onJump }: { busy: boolean; onJump: (id: number) => boolean }) {
    const data = useChanges(SID, busy);
    return <ChangesSection sessionId={SID} busy={busy} data={data} outputPaths={new Set()} onJumpToMessage={onJump} />;
}

function renderSection(onJump = vi.fn(() => true), busy = false) {
    return render(<Section busy={busy} onJump={onJump} />);
}

describe('ChangesSection', () => {
    it('shows nothing for a chat that changed no files', async () => {
        mocked.getSessionChanges.mockResolvedValue(NO_CHANGES);
        const { container } = renderSection();
        await waitFor(() => expect(mocked.getSessionChanges).toHaveBeenCalled());
        expect(container).toBeEmptyDOMElement();
    });

    it('says GAIA cannot be reached instead of the raw "Failed to fetch" (#6588)', async () => {
        mocked.getSessionChanges.mockRejectedValue(new TypeError('Failed to fetch'));
        renderSection();
        expect(await screen.findByText(new RegExp(escapeRe(tEn('chg.error', { error: tEn('request.gaiaUnreachable') }))))).toBeInTheDocument();
        expect(screen.queryByText(/Failed to fetch/)).not.toBeInTheDocument();
    });

    it('totals the chat and lists each file with its lines and turns', async () => {
        renderSection();
        expect(await screen.findByText(totalText(CHANGES, tEn))).toBeInTheDocument();
        expect(screen.getByRole('button', { name: /^Changes/ })).toHaveTextContent(tEn('chg.summary', { files: tEn('chg.files.other', { n: 3 }), counts: isolate('+13 \u22124', 'ltr') }));
        expect(screen.getByText('app.py').closest('li')).toHaveTextContent(`${tEn('chg.edited')} · +1 −1 · ${tEn('chg.turns', { n: 2 })}`);
        expect(screen.getByText('util.py').closest('li')).toHaveTextContent(tEn('chg.created'));
        expect(screen.getByText('old.txt').closest('li')).toHaveTextContent(tEn('chg.deleted'));
    });

    it('jumps to the last turn that changed a file', async () => {
        const jump = vi.fn(() => true);
        renderSection(jump);
        fireEvent.click(await screen.findByRole('button', { name: tEn('chg.goToLast', { name: 'app.py' }) }));
        expect(jump).toHaveBeenCalledWith(4);
    });

    it('flags a file changed outside GAIA since', async () => {
        mocked.getSessionChanges.mockResolvedValue({
            ...CHANGES,
            files: [file({ changed_since: 'changed after this turn' })],
        });
        renderSection();
        expect(await screen.findByText(tEn('chg.outside', { when: 'changed after this turn' }), { exact: false })).toBeInTheDocument();
    });

    it('reviews every file as one diff across turns', async () => {
        renderSection();
        fireEvent.click(await screen.findByRole('button', { name: tEn('chg.review') }));
        const dialog = screen.getByRole('dialog', { name: tEn('chg.review') });
        expect(dialog).toHaveTextContent('C:\\repo\\app.py');
        expect(dialog).toHaveTextContent('x = 2');
        expect(dialog).toHaveTextContent('C:\\repo\\util.py');
        const filter = within(dialog).getByRole('searchbox');
        expect(filter).toHaveFocus();
        fireEvent.change(filter, { target: { value: 'UTIL' } });
        expect(dialog).not.toHaveTextContent('app.py');
        expect(dialog).toHaveTextContent('1 / 3');
        fireEvent.change(filter, { target: { value: '' } });
        expect(dialog).toHaveTextContent('app.py');
    });

    it('undoes everything only after confirmation', async () => {
        mocked.undoAllChanges.mockResolvedValue({
            turn_ids: ['t1', 't2'], restored: ['a', 'b'], removed: ['c'], brought_back: [], kept_folders: [], untracked: [], incomplete: false,
        });
        mocked.listTurnChanges.mockResolvedValue({ turns: [] });
        const undone: string[] = [];
        const onUndo = (e: Event) => undone.push((e as CustomEvent<string>).detail);
        window.addEventListener('gaia:changes-undone', onUndo);
        renderSection();
        fireEvent.click(await screen.findByRole('button', { name: tEn('chg.undoAll') }));
        expect(mocked.undoAllChanges).not.toHaveBeenCalled();
        const confirm = screen.getByRole('group', { name: tEn('chg.confirmLabel') });
        expect(confirm).toHaveTextContent(tEn('chg.confirm.other', { files: tEn('chg.files.other', { n: 3 }) }));
        fireEvent.click(within(confirm).getByRole('button', { name: tEn('chg.undoAll') }));
        await waitFor(() => expect(mocked.undoAllChanges).toHaveBeenCalledWith(SID, false, []));
        expect(await screen.findByRole('status')).toHaveTextContent(undoneText({ restored: ['a', 'b'], removed: ['c'], brought_back: [], kept_folders: [] }, tEn));
        expect(undone).toEqual([SID]);
        expect(mocked.listTurnChanges).toHaveBeenCalledWith(SID);
        window.removeEventListener('gaia:changes-undone', onUndo);
        // The list empties after Undo all; the result stays readable.
        mocked.getSessionChanges.mockResolvedValue(NO_CHANGES);
        act(() => { window.dispatchEvent(new CustomEvent('gaia:changes-undone', { detail: SID })); });
        await waitFor(() => expect(screen.queryByText('app.py')).not.toBeInTheDocument());
        expect(announce).toHaveBeenCalledWith(expect.stringContaining(tEn('turnUndo.done.restored', { n: 2 })));
    });

    it('Undo all that stops part-way says how many it put back and lists the rest', async () => {
        mocked.undoAllChanges.mockRejectedValue(Object.assign(new Error('Putting the files back also failed'), {
            reason: 'undo_partial',
            httpStatus: 409,
            body: { status: 'undo_partial', put_back: 1, total: 3, not_changed: ['C:\\repo\\util.py', 'C:\\repo\\old.txt'] },
        }));
        renderSection();
        fireEvent.click(await screen.findByRole('button', { name: tEn('chg.undoAll') }));
        const confirm = screen.getByRole('group', { name: tEn('chg.confirmLabel') });
        fireEvent.click(within(confirm).getByRole('button', { name: tEn('chg.undoAll') }));
        const alert = await screen.findByRole('alert');
        expect(alert).toHaveTextContent(tEn('turnUndo.partial.other', { a: 1, n: 3 }));
        expect(alert).not.toHaveTextContent('Nothing changed');
        const names = alert.querySelectorAll('.undo-confirm-name');
        expect(names).toHaveLength(2);
        expect(names[0]).toHaveAttribute('aria-label', 'C:\\repo\\util.py');
    });

    it("Undo all shows the PC's sentence when it doesn't know a chosen original", async () => {
        const message = 'No separate original for a selected file. Nothing was restored.';
        mocked.undoAllChanges.mockRejectedValue(Object.assign(new Error(message), {
            detail: message, reason: 'undo_unknown_original', httpStatus: 409, body: { status: 'undo_unknown_original', message },
        }));
        renderSection();
        fireEvent.click(await screen.findByRole('button', { name: tEn('chg.undoAll') }));
        fireEvent.click(within(screen.getByRole('group', { name: tEn('chg.confirmLabel') })).getByRole('button', { name: tEn('chg.undoAll') }));
        expect(await screen.findByRole('alert')).toHaveTextContent(message);
    });

    it('cancelling Undo all runs nothing', async () => {
        renderSection();
        fireEvent.click(await screen.findByRole('button', { name: tEn('chg.undoAll') }));
        fireEvent.click(screen.getByRole('button', { name: tEn('sp.cancel') }));
        expect(mocked.undoAllChanges).not.toHaveBeenCalled();
    });

    it('on a conflict, offers to undo anyway and only then forces', async () => {
        mocked.undoAllChanges
            .mockRejectedValueOnce(conflictError('1 file(s) changed after this chat last changed them: app.py.'))
            .mockResolvedValueOnce({ turn_ids: [], restored: ['app.py'], removed: [], kept_folders: [], untracked: [], incomplete: false });
        mocked.listTurnChanges.mockResolvedValue({ turns: [] });
        renderSection();
        fireEvent.click(await screen.findByRole('button', { name: tEn('chg.undoAll') }));
        fireEvent.click(within(screen.getByRole('group', { name: tEn('chg.confirmLabel') })).getByRole('button', { name: tEn('chg.undoAll') }));
        expect(await screen.findByRole('alert')).toHaveTextContent('changed after this chat last changed them');
        expect(mocked.undoAllChanges).toHaveBeenCalledTimes(1);
        fireEvent.click(screen.getByRole('button', { name: tEn('chg.undoAnyway') }));
        await waitFor(() => expect(mocked.undoAllChanges).toHaveBeenLastCalledWith(SID, true, []));
    });

    it('offers the original of a file that also changed mid-turn, and names the saved copy', async () => {
        mocked.getSessionChanges.mockResolvedValue({
            ...CHANGES,
            files: CHANGES.files.map((f, i) => (i === 0 ? { ...f, turn_start: 'restore' as const } : f)),
        });
        mocked.undoAllChanges.mockResolvedValueOnce({
            turn_ids: ['t1'], restored: ['app.py'], removed: [], kept_folders: [],
            kept_copies: ['C:\\gaia\\t1\\kept\\app.py'], untracked: [], incomplete: false,
        });
        mocked.listTurnChanges.mockResolvedValue({ turns: [] });
        renderSection();
        fireEvent.click(await screen.findByRole('button', { name: tEn('chg.undoAll') }));
        const box = screen.getByRole('checkbox', { name: /Restore the original file/ });
        expect(box).not.toBeChecked();
        fireEvent.click(box);
        fireEvent.click(within(screen.getByRole('group', { name: tEn('chg.confirmLabel') })).getByRole('button', { name: tEn('chg.undoAll') }));
        expect(await screen.findByRole('status')).toHaveTextContent('saved in C:\\gaia\\t1\\kept for as long as');
        expect(mocked.undoAllChanges).toHaveBeenCalledWith(SID, false, [CHANGES.files[0].path]);
    });

    it("can't undo while a reply is running", async () => {
        renderSection(vi.fn(() => true), true);
        expect(await screen.findByRole('button', { name: tEn('chg.undoAll') })).toBeDisabled();
    });

    it('notes commands that may have changed files it cannot see', async () => {
        mocked.getSessionChanges.mockResolvedValue({
            ...CHANGES,
            incomplete: true,
            untracked: [
                { kind: 'run_python', detail: 'save totals', paths: [] },
                { kind: 'shell', detail: 'npm run build', paths: [] },
                { kind: 'run_python', detail: 'write the chart', paths: [] },
            ],
        });
        renderSection();
        expect(await screen.findByRole('note')).toHaveTextContent(
            untrackedWarning([
                { kind: 'run_python', detail: 'save totals', paths: [] },
                { kind: 'shell', detail: 'npm run build', paths: [] },
                { kind: 'run_python', detail: 'write the chart', paths: [] },
            ], { inChat: true }, tEn),
        );
    });

    it('re-reads totals when a reply ends', async () => {
        const { rerender } = renderSection();
        await waitFor(() => expect(mocked.getSessionChanges).toHaveBeenCalledTimes(1));
        rerender(<Section busy onJump={() => true} />);
        rerender(<Section busy={false} onJump={() => true} />);
        await waitFor(() => expect(mocked.getSessionChanges).toHaveBeenCalledTimes(2));
    });
});

describe('ChangesSection git', () => {
    beforeEach(() => {
        mocked.getSessionGit.mockResolvedValue({ available: true, repos: [REPO] });
    });

    it('commits only after the drafted message is shown and confirmed, with the user’s edits', async () => {
        mocked.commitChanges.mockResolvedValue({ root: REPO.root, commit: 'abc1234', files: ['app.py', 'util.py', 'old.txt'], ignored: [] });
        renderSection();
        fireEvent.click(await screen.findByRole('button', { name: tEn('chatGit.commit') }));
        expect(mocked.commitChanges).not.toHaveBeenCalled();
        const dialog = screen.getByRole('dialog', { name: tEn('chatGit.commitTitle') });
        const summary = within(dialog).getByLabelText(tEn('chatGit.summary'));
        expect(summary).toHaveValue('Add a helper for the totals');
        fireEvent.change(summary, { target: { value: 'Add totals helper' } });
        fireEvent.click(within(dialog).getByRole('button', { name: tEn('chatGit.commitFiles', { files: tEn('chg.files.other', { n: 3 }) }) }));
        await waitFor(() => expect(mocked.commitChanges).toHaveBeenCalledWith(
            SID, 'C:\\repo', 'Add totals helper\n\nFiles:\n- app.py\n- util.py\n- old.txt',
        ));
        expect(await screen.findByText(tEn('chatGit.saved', { files: tEn('chg.files.other', { n: 3 }), id: isolate('abc1234', 'ltr') }), { exact: false })).toBeInTheDocument();
    });

    it('answers Commit with an empty title by marking the title, focusing it and saying what to do', async () => {
        renderSection();
        fireEvent.click(await screen.findByRole('button', { name: tEn('chatGit.commit') }));
        const dialog = screen.getByRole('dialog', { name: tEn('chatGit.commitTitle') });
        const summary = within(dialog).getByLabelText(tEn('chatGit.summary'));
        fireEvent.change(summary, { target: { value: '  ' } });
        const go = within(dialog).getByRole('button', { name: tEn('chatGit.commitFiles', { files: tEn('chg.files.other', { n: 3 }) }) });
        expect(go).toBeEnabled();

        fireEvent.click(go);

        expect(mocked.commitChanges).not.toHaveBeenCalled();
        expect(summary).toHaveFocus();
        expect(summary).toHaveAttribute('aria-invalid', 'true');
        expect(within(dialog).getByRole('alert')).toHaveTextContent('Add a title first.');
        fireEvent.change(summary, { target: { value: 'A title' } });
        await waitFor(() => expect(within(dialog).queryByRole('alert')).toBeNull());
    });

    it('answers Open PR with an empty title the same way', async () => {
        renderSection();
        fireEvent.click(await screen.findByRole('button', { name: tEn('chatGit.createPr') }));
        const dialog = screen.getByRole('dialog', { name: tEn('chatGit.prTitle') });
        const title = within(dialog).getByLabelText(tEn('chatGit.title'));
        fireEvent.change(title, { target: { value: '' } });
        fireEvent.click(within(dialog).getByRole('button', { name: tEn('chatGit.publish') }));
        expect(mocked.createPullRequest).not.toHaveBeenCalled();
        expect(title).toHaveFocus();
        expect(within(dialog).getByRole('alert')).toHaveTextContent('Add a title first.');
    });

    it('shows every eligible commit path even if only one had edits at the last status check', async () => {
        mocked.getSessionGit.mockResolvedValue({
            available: true, repos: [{ ...REPO, uncommitted: ['util.py'] }],
        });
        renderSection();
        fireEvent.click(await screen.findByRole('button', { name: /Commit…/ }));
        const dialog = screen.getByRole('dialog', { name: 'Commit this chat’s changes' });
        expect(within(dialog).getAllByRole('listitem')).toHaveLength(3);
        expect(within(dialog).getByText('Uncommitted').parentElement).toHaveTextContent('util.py');
        expect(within(dialog).getByRole('button', { name: 'Commit changes' })).toBeEnabled();
        expect(dialog).toHaveTextContent('including any you made outside GAIA');
    });

    it('names the files git ignores as left out of the commit', async () => {
        mocked.getSessionGit.mockResolvedValue({
            available: true,
            repos: [{ ...REPO, files: ['app.py'], uncommitted: ['app.py'], ignored: ['out/summary.csv'] }],
        });
        renderSection();
        fireEvent.click(await screen.findByRole('button', { name: tEn('chatGit.commit') }));
        const dialog = screen.getByRole('dialog', { name: tEn('chatGit.commitTitle') });
        expect(within(dialog).getByText('out/summary.csv').parentElement).toHaveTextContent(tEn('chatGit.ignore'));
        expect(within(dialog).getByRole('button', { name: 'Commit 1 file' })).toBeInTheDocument();
    });

    it('a repo whose only changes are ignored is not shown as committed', async () => {
        mocked.getSessionGit.mockResolvedValue({
            available: true,
            repos: [{ ...REPO, files: [], uncommitted: [], ignored: ['build/a.bin'] }],
        });
        renderSection();
        expect(await screen.findByRole('button', { name: tEn('chatGit.commit') })).toBeDisabled();
        expect(screen.queryByText(new RegExp(`· ${tEn('chatGit.committed')}`))).not.toBeInTheDocument();
    });

    it('closing the commit dialog runs nothing', async () => {
        renderSection();
        fireEvent.click(await screen.findByRole('button', { name: tEn('chatGit.commit') }));
        fireEvent.click(within(screen.getByRole('dialog', { name: tEn('chatGit.commitTitle') })).getByRole('button', { name: tEn('turnChanges.cancel') }));
        expect(screen.queryByRole('dialog')).not.toBeInTheDocument();
        expect(mocked.commitChanges).not.toHaveBeenCalled();
    });

    it('opens a pull request only after confirmation, and shows where', async () => {
        mocked.createPullRequest.mockResolvedValue({ root: REPO.root, url: 'https://github.com/o/r/pull/7' });
        renderSection();
        fireEvent.click(await screen.findByRole('button', { name: tEn('chatGit.createPr') }));
        const dialog = screen.getByRole('dialog', { name: tEn('chatGit.prTitle') });
        expect(within(dialog).getByText('feature/totals')).toBeVisible();
        expect(within(dialog).getByText('origin')).toBeVisible();
        expect(dialog).toHaveTextContent(tEn('chatGit.prHelp'));
        expect(dialog).toHaveTextContent(tEn('chatGit.localEdits'));
        expect(dialog).toHaveTextContent(/Files touched in this chat.*3/);
        expect(within(dialog).getAllByText(tEn('chatGit.uncommitted'))).toHaveLength(3);
        expect(mocked.createPullRequest).not.toHaveBeenCalled();
        fireEvent.click(within(dialog).getByRole('button', { name: tEn('chatGit.publish') }));
        await waitFor(() => expect(mocked.createPullRequest).toHaveBeenCalledWith(SID, 'C:\\repo', REPO.draft.title, REPO.draft.body));
        expect(await screen.findByText(tEn('chatGit.opened', { url: isolate('https://github.com/o/r/pull/7', 'ltr') }), { exact: false })).toBeInTheDocument();
    });

    it.each([false, true])('never guesses the commit status when it has no pending paths (unchecked %s)', async (unknown) => {
        const why = 'Git status was unavailable.';
        mocked.getSessionGit.mockResolvedValue({
            available: true, repos: [{ ...REPO, uncommitted: [], status_unchecked: unknown ? why : undefined }],
        });
        renderSection();
        fireEvent.click(await screen.findByRole('button', { name: /Create PR…/ }));
        const dialog = screen.getByRole('dialog', { name: 'Create a pull request' });
        expect(Boolean(within(dialog).queryByText(why))).toBe(unknown);
        expect(dialog).not.toHaveTextContent('Uncommitted');
        expect(within(dialog).getAllByRole('listitem')).toHaveLength(3);
    });

    it.each([
        ["You're on main. Switch to a new branch to open a pull request.", /Du bist auf main/],
        ['Install the GitHub CLI (gh) to open a pull request from here.', /Installiere GitHub/],
        ['This repository has no remote to push to.', /kein Remote/],
        ['Server refused this repository.', /Server refused/],
    ] as const)('explains %s in the selected language when known', async (reason, translated) => {
        const locale = useChatStore.getState().locale;
        useChatStore.setState({ locale: 'de' });
        try {
            mocked.getSessionGit.mockResolvedValue({
                available: true,
                repos: [{ ...REPO, branch: 'main', pr_blocked: reason,
                    status_unchecked: "This repository's git settings name programs that `git status` would run, so GAIA didn't check which of these files are committed." }],
            });
            renderSection();
            expect(await screen.findByText(translated)).toBeVisible();
            expect(screen.getByText(/Programme starten/)).toBeVisible();
        } finally {
            act(() => useChatStore.setState({ locale }));
        }
    });

    it('explains why a PR cannot be opened from here', async () => {
        mocked.getSessionGit.mockResolvedValue({
            available: true,
            repos: [{ ...REPO, branch: 'main', pr_blocked: "You're on main. Switch to a new branch to open a pull request." }],
        });
        renderSection();
        expect(await screen.findByRole('button', { name: tEn('chatGit.createPr') })).toBeDisabled();
        expect(screen.getByText(/Switch to a new branch/)).toBeInTheDocument();
    });

    it('says why it did not check a repo whose config names programs, and still offers the commit', async () => {
        const why = "This repository's git settings name programs that `git status` would run, so GAIA didn't check which of these files are committed.";
        mocked.getSessionGit.mockResolvedValue({
            available: true,
            repos: [{ ...REPO, uncommitted: [], status_unchecked: why }],
        });
        renderSection();
        const commit = await screen.findByRole('button', { name: /Commit…/ });
        expect(screen.getByText(why)).toBeInTheDocument();
        expect(screen.queryByText(/· committed/)).not.toBeInTheDocument();
        expect(commit).toBeEnabled();
        fireEvent.click(commit);
        const dialog = screen.getByRole('dialog', { name: 'Commit this chat’s changes' });
        expect(within(dialog).getByRole('button', { name: 'Commit changes' })).toBeInTheDocument();
        expect(within(dialog).getAllByRole('listitem')).toHaveLength(3);
        expect(mocked.commitChanges).not.toHaveBeenCalled();
    });

    it('shows a refused commit in the dialog and keeps it open', async () => {
        mocked.commitChanges.mockRejectedValue(new Error('`git commit -F` failed: pre-commit hook failed'));
        renderSection();
        fireEvent.click(await screen.findByRole('button', { name: tEn('chatGit.commit') }));
        const dialog = screen.getByRole('dialog', { name: tEn('chatGit.commitTitle') });
        await act(async () => { fireEvent.click(within(dialog).getByRole('button', { name: tEn('chatGit.commitFiles', { files: tEn('chg.files.other', { n: 3 }) }) })); });
        expect(within(dialog).getByRole('alert')).toHaveTextContent('pre-commit hook failed');
    });

    it('offers nothing when the changed files are not in a git repository', async () => {
        mocked.getSessionGit.mockResolvedValue({ available: true, repos: [] });
        renderSection();
        await screen.findByText(readsAs('3 files changed, +13 −4'));
        expect(screen.queryByRole('button', { name: tEn('chatGit.commit') })).not.toBeInTheDocument();
    });
});

describe('ChangesSection in Arabic', () => {
    it('renders the section, its git row and the commit dialog in Arabic', async () => {
        mocked.getSessionGit.mockResolvedValue({ available: true, repos: [REPO] });
        useChatStore.setState({ locale: 'ar' });
        try {
            const ar = translator('ar');
            renderSection();
            fireEvent.click(await screen.findByRole('button', { name: ar('chatGit.commit') }));
            const dialog = screen.getByRole('dialog', { name: ar('chatGit.commitTitle') });
            expect(dialog).toHaveTextContent(ar('chatGit.commitHelp', { root: isolate(REPO.root, 'ltr'), branch: isolate(REPO.branch, 'ltr') }));
            expect(within(dialog).getByRole('button', { name: ar('chatGit.commitFiles', { files: ref('chg.files.other', { n: 3 }) }) })).toBeInTheDocument();
        } finally {
            useChatStore.setState({ locale: 'en' });
        }
    });
});

describe('totalText', () => {
    it('keeps the signed counts as one left-to-right value in Arabic', () => {
        expect(totalText(CHANGES, translator('ar'))).toContain(isolate('+13 \u22124', 'ltr'));
    });

    it('reads like a sentence', () => {
        expect(stripIsolates(totalText(CHANGES))).toBe('3 files changed, +13 \u22124');
        expect(stripIsolates(totalText({ ...CHANGES, totals: { files: 1, additions: 0, deletions: 2, uncounted: 0 } }))).toBe('1 file changed, +0 \u22122');
    });
});

describe('ChangesSection marks hidden characters in names', () => {
    it('shows a right-to-left override as a code in the list and in the review', async () => {
        mocked.getSessionChanges.mockResolvedValue({
            ...CHANGES,
            files: [file({ path: 'C:\\repo\\invoice\u202Etxt.md', message_ids: [2] })],
            totals: { files: 1, additions: 1, deletions: 1, uncounted: 0 },
        });
        renderSection();
        const name = await waitFor(() => {
            const found = document.querySelector('.sp-change .sp-item-name');
            expect(found).not.toBeNull();
            return found!;
        });
        expect(name.textContent).toBe('invoice[U+202E]txt.md');
        expect(name.getAttribute('title')).toBe('C:\\repo\\invoice[U+202E]txt.md');

        fireEvent.click(screen.getByRole('button', { name: /Review changes/ }));
        const dialog = screen.getByRole('dialog', { name: 'Review changes' });
        expect(dialog).toHaveTextContent('C:\\repo\\invoice[U+202E]txt.md');
        expect(document.body.textContent).not.toContain('\u202E');
    });
});

describe('ChangesSection git line marks hidden characters', () => {
    it('shows an override in the repository folder and branch as a code', async () => {
        const rlo = String.fromCodePoint(0x202e);
        mocked.getSessionGit.mockResolvedValue({
            available: true, repos: [{ ...REPO, root: `C:\\repo${rlo}x`, branch: `fix${rlo}y` }],
        });
        renderSection();
        const line = await waitFor(() => {
            const found = document.querySelector('.sp-git-repo .sp-meta');
            expect(found).not.toBeNull();
            return found!;
        });
        expect(line.textContent).toContain('repo[U+202E]x · fix[U+202E]y');
        expect(line.getAttribute('title')).toBe('C:\\repo[U+202E]x');
        fireEvent.click(screen.getByRole('button', { name: /Commit…/ }));
        expect(screen.getByRole('dialog').textContent!.replace(/[\u2066-\u2069]/g, '')).toContain('In C:\\repo[U+202E]x on fix[U+202E]y.');
        expect(document.body.innerHTML).not.toContain(rlo);
    });
});
