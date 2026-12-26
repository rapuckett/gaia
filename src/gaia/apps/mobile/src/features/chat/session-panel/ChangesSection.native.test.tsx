// Copyright(C) 2026 Advanced Micro Devices, Inc. All rights reserved.
// SPDX-License-Identifier: MIT

import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { fireEvent, render, screen, within } from '@testing-library/react-native';
import { Platform, StyleSheet } from 'react-native';
import { isolate } from '@webui/i18n/registry';

import type { SessionChanges } from '@/api/client.types';
import { GaiaApiError } from '@/api/errors';
import { createFakeClient } from '@/api/fake';
import { GaiaClientProvider } from '@/data';
import { translator } from '@/i18n/useT';
import { useLocaleStore } from '@/state/locale';
import { ThemeProvider, breakPath, useTheme } from '@/ui';

import { ChangesSection } from './ChangesSection';

jest.mock('react-native-safe-area-context', () => ({ useSafeAreaInsets: () => ({ top: 0, bottom: 0, left: 0, right: 0 }) }));

const t = translator('en');
const changes: SessionChanges = {
    files: [
        {
            path: '/work/a.txt',
            change: 'edited',
            unified: '',
            binary: false,
            too_large: false,
            truncated: false,
            additions: 2,
            deletions: 1,
            before_size: 1,
            after_size: 2,
            message_ids: [7],
            changed_since: null,
        },
    ],
    totals: { files: 1, additions: 2, deletions: 1, uncounted: 0 },
    turns: 1,
    pending: false,
    untracked: [],
    incomplete: false,
};

function Probe({ onColors }: { onColors: (c: { warning: string; danger: string }) => void }) {
    const { colors } = useTheme();
    onColors({ warning: colors.accentYellowDim, danger: colors.dangerDim });
    return null;
}

const refusal = (status: number, code: string) =>
    new GaiaApiError(status, "the PC's own words", undefined, undefined, { status: code, message: "the PC's own words", restored: [], removed: [] });

async function undoAllAgainst(error: GaiaApiError) {
    const client = createFakeClient({ sessionChanges: { s1: changes }, undoConflict: error });
    let colors = { warning: '', danger: '' };
    await render(
        <QueryClientProvider client={new QueryClient({ defaultOptions: { queries: { retry: false } } })}>
            <GaiaClientProvider client={client}>
                <ThemeProvider>
                    <Probe onColors={(c) => (colors = c)} />
                    <ChangesSection sessionId="s1" live={false} />
                </ThemeProvider>
            </GaiaClientProvider>
        </QueryClientProvider>,
    );
    await fireEvent.press(await screen.findByTestId('changes-undo-all'));
    await fireEvent.press(screen.getByTestId('changes-undo-confirm'));
    const notice = await screen.findByTestId('changes-undo-message');
    const fill = () => StyleSheet.flatten(notice.props.style).backgroundColor;
    return { client, fill, colors: () => colors };
}

(Platform.OS === 'web' ? describe.skip : describe)('Undo all, refused', () => {
    afterEach(() => useLocaleStore.getState().setLocale(null));

    it.each([
        [403, 'undo_outside_folders', 'changes.undoOutsideFolders'],
        [403, 'undo_force_on_pc', 'changes.undoForceOnPc'],
        [409, 'undo_unsafe_record', 'changes.undoUnsafeRecordShort'],
    ] as const)('%i %s is said in amber, in our words, and Undo all stays usable', async (status, code, key) => {
        const { client, fill, colors } = await undoAllAgainst(refusal(status, code));
        screen.getByText(t(key));
        expect(screen.queryByText("the PC's own words")).toBeNull();
        expect(fill()).toBe(colors().warning);
        expect(screen.queryByTestId('changes-undo-force')).toBeNull();
        expect(client.undone).toEqual([{ sessionId: 's1', turnId: '*' }]);
        await fireEvent.press(screen.getByTestId('changes-undo-all'));
        screen.getByTestId('changes-undo-confirm');
    });

    it("says a refusal in the app's language", async () => {
        useLocaleStore.getState().setLocale('ar');
        await undoAllAgainst(refusal(403, 'undo_outside_folders'));
        screen.getByText(translator('ar').bare('changes.undoOutsideFolders'), { exact: false });
    });

    it('shows a status it does not know as an ordinary failure, in red', async () => {
        const { fill, colors } = await undoAllAgainst(refusal(403, 'undo_something_new'));
        screen.getByText(t('mobileApp.chg.undoFailedShort'));
        screen.getByText("the PC's own words");
        expect(fill()).toBe(colors().danger);
    });

    it('after a conflict says in amber that it has to be finished on the PC, offers to keep the changes, and names the files under Details', async () => {
        const sentenceFromPc = '2 file(s) changed: /work/a.txt. Nothing was restored.';
        const long = 'a-very-long-quarterly-report-name-edited-by-hand.txt';
        const conflict = new GaiaApiError(409, sentenceFromPc, undefined, undefined, { status: 'conflict', conflicts: [{ path: '/work/a.txt', reason: 'edited' }, { path: `C:\\work\\${long}`, reason: 'edited' }] });
        const { client, fill, colors } = await undoAllAgainst(conflict);
        screen.getByText(t.compose((say) => `${say('mobileApp.changes.undoConflict')} ${say('changes.undoForceOnPc')}`));
        expect(fill()).toBe(colors().warning);
        expect(screen.queryByTestId('changes-undo-force')).toBeNull();
        expect(screen.queryByText(t('chg.undoAnyway'))).toBeNull();
        expect(screen.queryByTestId('changes-undo-details-text')).toBeNull();
        await fireEvent.press(screen.getByTestId('changes-undo-details-toggle'));
        const list = within(await screen.findByTestId('changes-undo-details-text'));
        list.getByText(isolate('a.txt', 'ltr'));
        list.getByLabelText(long);
        expect(screen.queryByText(sentenceFromPc)).toBeNull();
        expect(client.undone).toEqual([{ sessionId: 's1', turnId: '*' }]);

        await fireEvent.press(screen.getByTestId('changes-undo-keep'));
        expect(screen.queryByTestId('changes-undo-message')).toBeNull();
        screen.getByTestId('changes-undo-all');
    });

    it('shows the PC sentence whole under Details when the conflict has no list of files', async () => {
        const sentenceFromPc = 'You changed /work/reports/a.txt since. Nothing was restored.';
        await undoAllAgainst(new GaiaApiError(409, sentenceFromPc, undefined, undefined, { status: 'conflict' }));
        expect(screen.queryByTestId('changes-undo-details-text')).toBeNull();
        await fireEvent.press(screen.getByTestId('changes-undo-details-toggle'));
        const detail = await screen.findByTestId('changes-undo-details-text');
        expect(detail.props.children).toBe(breakPath(sentenceFromPc));
        expect(detail.props.accessibilityLabel).toBe(sentenceFromPc);
        expect(StyleSheet.flatten(detail.props.style)).toMatchObject({ writingDirection: 'ltr' });
    });
});

(Platform.OS === 'web' ? describe.skip : describe)('Undo all failure', () => {
    it('keeps the PC reason out of the sentence, on its own line', async () => {
        const reason = 'disk is read-only';
        const client = createFakeClient({ sessionChanges: { s1: changes }, undoConflict: new GaiaApiError(500, reason) });
        await render(
            <QueryClientProvider client={new QueryClient({ defaultOptions: { queries: { retry: false } } })}>
                <GaiaClientProvider client={client}>
                    <ThemeProvider>
                        <ChangesSection sessionId="s1" live={false} />
                    </ThemeProvider>
                </GaiaClientProvider>
            </QueryClientProvider>,
        );

        await fireEvent.press(await screen.findByTestId('changes-undo-all'));
        await fireEvent.press(screen.getByTestId('changes-undo-confirm'));
        const sentence = await screen.findByText(t('mobileApp.chg.undoFailedShort'));
        expect(sentence.props.children).not.toContain(reason);
        expect(await screen.findByText(reason)).toBeTruthy();
    });
});

(Platform.OS === 'web' ? describe.skip : describe)('Undo all confirm accessibility', () => {
    it('reads the sentence as a header, then reaches Undo all and Cancel on their own', async () => {
        const client = createFakeClient({ sessionChanges: { s1: changes } });
        await render(
            <QueryClientProvider client={new QueryClient({ defaultOptions: { queries: { retry: false } } })}>
                <GaiaClientProvider client={client}>
                    <ThemeProvider>
                        <ChangesSection sessionId="s1" live={false} />
                    </ThemeProvider>
                </GaiaClientProvider>
            </QueryClientProvider>,
        );
        await fireEvent.press(await screen.findByTestId('changes-undo-all'));

        const prompt = screen.getByRole('header');
        expect(prompt.props.accessibilityRole).toBe('header');
        for (const id of ['changes-undo-confirm', 'changes-undo-cancel']) {
            type Node = { parent: Node | null; props: { accessible?: boolean } };
            for (let node = (screen.getByTestId(id) as unknown as Node).parent; node; node = node.parent) {
                expect(node.props.accessible).not.toBe(true);
            }
        }
        expect(screen.getByRole('button', { name: t('chg.undoAll') })).toBeTruthy();
        expect(screen.getByRole('button', { name: t('mobileApp.changes.cancel') })).toBeTruthy();
    });
});

(Platform.OS === 'web' ? describe.skip : describe)('Git status not checked', () => {
    const repo = {
        root: '/work',
        branch: 'main',
        remote: 'origin',
        default_branch: 'main',
        gh: true,
        files: ['/work/a.txt'],
        uncommitted: [] as string[],
        ignored: [],
        draft: { title: '', body: '' },
        pr_blocked: null,
    };
    const show = async (r: object) => {
        const client = createFakeClient({ sessionChanges: { s1: changes }, sessionGit: { s1: { available: true, repos: [r as never] } } });
        await render(
            <QueryClientProvider client={new QueryClient({ defaultOptions: { queries: { retry: false } } })}>
                <GaiaClientProvider client={client}>
                    <ThemeProvider>
                        <ChangesSection sessionId="s1" live={false} />
                    </ThemeProvider>
                </GaiaClientProvider>
            </QueryClientProvider>,
        );
        await screen.findByTestId('changes-commit');
    };

    it('keeps Commit open, shows the reason, and never says committed', async () => {
        await show({ ...repo, status_unchecked: 'not checked here' });
        expect(screen.getByText(t('mobileApp.changes.git.statusUnchecked'))).toBeTruthy();
        expect(screen.queryByText('not checked here')).toBeNull();
        expect(screen.getByTestId('changes-commit').props.accessibilityState?.disabled).toBeFalsy();
        expect(screen.queryByText(t('mobileApp.changes.git.nothingToCommit'))).toBeNull();
        expect(screen.queryByText(` · ${t('mobileApp.changes.git.committed')}`, { exact: false })).toBeNull();
    });

    it('still disables Commit and says nothing to commit for a checked clean repo', async () => {
        await show(repo);
        expect(screen.getByTestId('changes-commit').props.accessibilityState?.disabled).toBe(true);
        expect(screen.getByText(t('mobileApp.changes.git.nothingToCommit'))).toBeTruthy();
    });
});

(Platform.OS === 'web' ? describe.skip : describe)('Undo all, done or part-way', () => {
    const file = changes.files[0]!;
    const three: SessionChanges = {
        ...changes,
        files: [file, { ...file, path: '/work/new.txt', change: 'created' }, { ...file, path: '/work/gone.txt', change: 'deleted' }],
        totals: { files: 3, additions: 2, deletions: 1, uncounted: 0 },
    };

    async function undoAll(client: ReturnType<typeof createFakeClient>) {
        await render(
            <QueryClientProvider client={new QueryClient({ defaultOptions: { queries: { retry: false } } })}>
                <GaiaClientProvider client={client}>
                    <ThemeProvider>
                        <ChangesSection sessionId="s1" live={false} />
                    </ThemeProvider>
                </GaiaClientProvider>
            </QueryClientProvider>,
        );
        await fireEvent.press(await screen.findByTestId('changes-undo-all'));
        await fireEvent.press(screen.getByTestId('changes-undo-confirm'));
    }

    it('says each file once on the done line', async () => {
        await undoAll(createFakeClient({ sessionChanges: { s1: three } }));
        await screen.findByText('Put back 3 files: 1 restored, 1 deleted, 1 brought back.');
    });

    it('reads the answer of an older PC, which has no brought_back', async () => {
        const client = createFakeClient({ sessionChanges: { s1: three } });
        const older = { turn_ids: [], restored: ['/work/a.txt', '/work/gone.txt'], removed: ['/work/new.txt'], kept_folders: [], untracked: [], incomplete: false };
        await undoAll({ ...client, undoAllChanges: async () => older });
        await screen.findByText('Put back 3 files: 2 restored, 1 deleted.');
    });

    it('passes on how many files already matched, outside the number put back', async () => {
        const restored = ['/work/a.txt', '/work/b.txt'];
        const unchanged = 1;
        const client = createFakeClient({ sessionChanges: { s1: three } });
        const result = { turn_ids: [], restored, removed: [], unchanged, kept_folders: [], untracked: [], incomplete: false };
        await undoAll({ ...client, undoAllChanges: async () => result });
        await screen.findByText('Put back 2 files: 2 restored. 1 already matched.');
    });

    it('words an undo that found every file already matching', async () => {
        const restored: string[] = [];
        const unchanged = 3;
        const client = createFakeClient({ sessionChanges: { s1: three } });
        const result = { turn_ids: [], restored, removed: [], unchanged, kept_folders: [], untracked: [], incomplete: false };
        await undoAll({ ...client, undoAllChanges: async () => result });
        await screen.findByText(/3 already matched/);
        expect(screen.queryByText(/files?: ?\./)).toBeNull();
    });

    it('lists the files left unchanged and re-reads the changes', async () => {
        const body = { status: 'undo_partial', message: 'Undo failed on /work/new.txt.', put_back: 1, total: 3, not_changed: ['/work/new.txt', '/work/gone.txt'] };
        const client = createFakeClient({ sessionChanges: { s1: three }, undoConflict: new GaiaApiError(409, body.message, undefined, undefined, body) });
        const getSessionChanges = jest.fn(client.getSessionChanges);
        await undoAll({ ...client, getSessionChanges });
        await screen.findByText("GAIA put back 1 of 3 files. These weren't changed:");
        const list = within(screen.getByTestId('changes-undo-partial-files'));
        list.getByText(isolate('new.txt', 'ltr'));
        list.getByText(isolate('gone.txt', 'ltr'));
        expect(screen.queryByText(/Nothing (was )?(changed|restored)/i)).toBeNull();
        expect(screen.queryByTestId('changes-undo-message')).toBeNull();
        expect(getSessionChanges).toHaveBeenCalledTimes(2);
        screen.getByTestId('changes-undo-all');
    });
});
