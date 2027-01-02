// Copyright(C) 2026 Advanced Micro Devices, Inc. All rights reserved.
// SPDX-License-Identifier: MIT

import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { fireEvent, render, screen, within } from '@testing-library/react-native';
import { Platform, StyleSheet } from 'react-native';
import { isolate } from '@webui/i18n/registry';

import type { TurnChanges as Turn } from '@/api/client.types';
import { GaiaApiError } from '@/api/errors';
import { createFakeClient } from '@/api/fake';
import { GaiaClientProvider } from '@/data';
import { translator } from '@/i18n/useT';
import { useLocaleStore } from '@/state/locale';
import { ThemeProvider, UIProvider, breakPath, useTheme } from '@/ui';

import { TurnChanges } from './TurnChanges';

jest.mock('react-native-safe-area-context', () => ({
    useSafeAreaInsets: () => ({ top: 0, bottom: 0, left: 0, right: 0 }),
    SafeAreaProvider: ({ children }: { children: React.ReactNode }) => children,
}));

const t = translator('en');
const turn: Turn = {
    turn_id: 't1',
    session_id: 's1',
    message_id: 7,
    started_at: '2026-11-15T00:00:00Z',
    finished_at: '2026-11-15T00:01:00Z',
    restored_at: null,
    files: [{ path: '/work/a.txt', change: 'edited', tool: 'write_file' }],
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

async function undoAgainst(error: GaiaApiError) {
    const client = createFakeClient({ turnChanges: { s1: [turn] }, undoConflict: error });
    let colors = { warning: '', danger: '' };
    await render(
        <QueryClientProvider client={new QueryClient({ defaultOptions: { queries: { retry: false } } })}>
            <GaiaClientProvider client={client}>
                <ThemeProvider>
                    <Probe onColors={(c) => (colors = c)} />
                    <TurnChanges sessionId="s1" messageId={7} />
                </ThemeProvider>
            </GaiaClientProvider>
        </QueryClientProvider>,
    );
    await fireEvent.press(await screen.findByTestId('turn-changes-undo'));
    await fireEvent.press(screen.getByTestId('turn-changes-confirm'));
    const notice = await screen.findByTestId('turn-changes-message');
    const fill = () => StyleSheet.flatten(notice.props.style).backgroundColor;
    return { client, fill, colors: () => colors };
}

(Platform.OS === 'web' ? describe.skip : describe)('Undo this turn, refused', () => {
    afterEach(() => useLocaleStore.getState().setLocale(null));

    it.each([
        [403, 'undo_outside_folders', 'changes.undoOutsideFolders'],
        [403, 'undo_force_on_pc', 'changes.undoForceOnPc'],
        [409, 'undo_unsafe_record', 'changes.undoUnsafeRecordShort'],
    ] as const)('%i %s is said in amber, in our words, and Undo stays usable', async (status, code, key) => {
        const { client, fill, colors } = await undoAgainst(refusal(status, code));
        screen.getByText(t(key));
        expect(screen.queryByText("the PC's own words")).toBeNull();
        expect(fill()).toBe(colors().warning);
        expect(screen.queryByTestId('turn-changes-force')).toBeNull();
        expect(client.undone).toEqual([{ sessionId: 's1', turnId: 't1' }]);
        await fireEvent.press(screen.getByTestId('turn-changes-undo'));
        screen.getByTestId('turn-changes-confirm');
    });

    it("says a refusal in the app's language", async () => {
        useLocaleStore.getState().setLocale('ar');
        await undoAgainst(refusal(403, 'undo_outside_folders'));
        screen.getByText(translator('ar').bare('changes.undoOutsideFolders'), { exact: false });
    });

    it('shows a status it does not know as an ordinary failure, in red', async () => {
        const { fill, colors } = await undoAgainst(refusal(403, 'undo_something_new'));
        screen.getByText(t('mobileApp.error.httpNoDetail'));
        screen.getByText("the PC's own words");
        expect(fill()).toBe(colors().danger);
    });

    it('after a conflict says in amber that it has to be finished on the PC, offers to keep the changes, and names the files under Details', async () => {
        const sentenceFromPc = '2 file(s) changed: /work/a.txt. Nothing was restored.';
        const long = 'a-very-long-quarterly-report-name-edited-by-hand.txt';
        const conflict = new GaiaApiError(409, sentenceFromPc, undefined, undefined, { status: 'conflict', conflicts: [{ path: '/work/a.txt', reason: 'edited' }, { path: `C:\\work\\${long}`, reason: 'edited' }] });
        const { client, fill, colors } = await undoAgainst(conflict);
        screen.getByText(t.compose((say) => `${say('mobileApp.changes.undoTurnConflict')} ${say('changes.undoForceOnPc')}`));
        expect(fill()).toBe(colors().warning);
        expect(screen.queryByTestId('turn-changes-force')).toBeNull();
        expect(screen.queryByText(t('chg.undoAnyway'))).toBeNull();
        expect(screen.queryByTestId('turn-changes-details-text')).toBeNull();
        await fireEvent.press(screen.getByTestId('turn-changes-details-toggle'));
        const list = within(await screen.findByTestId('turn-changes-details-text'));
        list.getByText(isolate('a.txt', 'ltr'));
        list.getByLabelText(long);
        expect(screen.queryByText(sentenceFromPc)).toBeNull();
        expect(client.undone).toEqual([{ sessionId: 's1', turnId: 't1' }]);

        await fireEvent.press(screen.getByTestId('turn-changes-keep'));
        expect(screen.queryByTestId('turn-changes-message')).toBeNull();
        screen.getByTestId('turn-changes-undo');
    });

    it('shows the PC sentence whole under Details when the conflict has no list of files', async () => {
        const sentenceFromPc = 'You changed /work/reports/a.txt since. Nothing was restored.';
        await undoAgainst(new GaiaApiError(409, sentenceFromPc, undefined, undefined, { status: 'conflict' }));
        expect(screen.queryByTestId('turn-changes-details-text')).toBeNull();
        await fireEvent.press(screen.getByTestId('turn-changes-details-toggle'));
        const detail = await screen.findByTestId('turn-changes-details-text');
        expect(detail.props.children).toBe(breakPath(sentenceFromPc));
        expect(detail.props.accessibilityLabel).toBe(sentenceFromPc);
        expect(StyleSheet.flatten(detail.props.style)).toMatchObject({ writingDirection: 'ltr' });
    });

    it("draws the PC's name for a folder on one line, and speaks its sentence as sent", async () => {
        const sentenceFromPc = 'You changed [your home folder]/a.txt since. Nothing was restored.';
        await undoAgainst(new GaiaApiError(409, sentenceFromPc, undefined, undefined, { status: 'conflict' }));
        await fireEvent.press(screen.getByTestId('turn-changes-details-toggle'));
        const detail = await screen.findByTestId('turn-changes-details-text');
        expect(detail.props.children).toContain('[your\u00a0home\u00a0folder]/\u200Ba.txt');
        expect(detail.props.accessibilityLabel).toBe(sentenceFromPc);
    });
});

const three: Turn = {
    ...turn,
    files: [
        { path: '/work/a.txt', change: 'edited', tool: 'write_file' },
        { path: '/work/new.txt', change: 'created', tool: 'write_file' },
        { path: '/work/gone.txt', change: 'deleted', tool: 'delete_file' },
    ],
};

async function undo(client: ReturnType<typeof createFakeClient>) {
    await render(
        <QueryClientProvider client={new QueryClient({ defaultOptions: { queries: { retry: false } } })}>
            <GaiaClientProvider client={client}>
                <ThemeProvider>
                    <TurnChanges sessionId="s1" messageId={7} />
                </ThemeProvider>
            </GaiaClientProvider>
        </QueryClientProvider>,
    );
    await fireEvent.press(await screen.findByTestId('turn-changes-undo'));
    await fireEvent.press(screen.getByTestId('turn-changes-confirm'));
}

(Platform.OS === 'web' ? describe.skip : describe)('Undo this turn, done or part-way', () => {
    const partly = (over: object = {}) => {
        const body = { status: 'undo_partial', message: 'Undo failed on /work/new.txt.', put_back: 1, total: 3, not_changed: ['/work/new.txt', '/work/gone.txt'], ...over };
        return new GaiaApiError(409, body.message, undefined, undefined, body);
    };
    const counting = (undoConflict: GaiaApiError) => {
        const client = createFakeClient({ turnChanges: { s1: [three] }, undoConflict });
        const listTurnChanges = jest.fn(client.listTurnChanges);
        return { client: { ...client, listTurnChanges }, listTurnChanges };
    };

    it('says each file once on the done line', async () => {
        await undo(createFakeClient({ turnChanges: { s1: [three] } }));
        await screen.findByText('Put back 3 files: 1 restored, 1 deleted, 1 brought back.');
    });

    it('passes on how many files already matched, outside the number put back', async () => {
        const restored = ['/work/a.txt', '/work/b.txt'];
        const unchanged = 1;
        const client = createFakeClient({ turnChanges: { s1: [three] } });
        await undo({ ...client, undoTurn: async () => ({ turn_id: 't1', restored, removed: [], unchanged, kept_folders: [], untracked: [], incomplete: false }) });
        await screen.findByText('Put back 2 files: 2 restored. 1 already matched.');
    });

    it('words an undo that found every file already matching', async () => {
        const restored: string[] = [];
        const unchanged = 3;
        const client = createFakeClient({ turnChanges: { s1: [three] } });
        await undo({ ...client, undoTurn: async () => ({ turn_id: 't1', restored, removed: [], unchanged, kept_folders: [], untracked: [], incomplete: false }) });
        await screen.findByText(/3 already matched/);
        expect(screen.queryByText(/files?: ?\./)).toBeNull();
    });

    it('offers no second undo once done, before the changes are read again', async () => {
        const client = createFakeClient({ turnChanges: { s1: [three] } });
        const result = { turn_id: 't1', restored: ['/work/a.txt'], removed: [], kept_folders: [], untracked: [], incomplete: false };
        await undo({ ...client, undoTurn: async () => result });
        await screen.findByTestId('turn-changes-message');
        expect(screen.queryByTestId('turn-changes-undo')).toBeNull();
        screen.getByTestId('turn-changes-review');
    });

    it('lists the files left unchanged, keeps the PC account under Details and re-reads the changes', async () => {
        const { client, listTurnChanges } = counting(partly());
        await undo(client);
        await screen.findByText("GAIA put back 1 of 3 files. These weren't changed:");
        const list = within(screen.getByTestId('turn-changes-partial-files'));
        list.getByText(isolate('new.txt', 'ltr'));
        list.getByText(isolate('gone.txt', 'ltr'));
        expect(list.queryByText(isolate('a.txt', 'ltr'))).toBeNull();
        expect(screen.queryByText(/Nothing (was )?(changed|restored)/i)).toBeNull();
        expect(listTurnChanges).toHaveBeenCalledTimes(2);
        await fireEvent.press(screen.getByTestId('turn-changes-details-toggle'));
        await screen.findByTestId('turn-changes-details-text');
        screen.getByTestId('turn-changes-undo');
    });

    it('falls back to the ordinary failure when the answer has no counts', async () => {
        const { client, listTurnChanges } = counting(partly({ put_back: undefined, total: undefined, not_changed: undefined }));
        await undo(client);
        await screen.findByTestId('turn-changes-message');
        expect(screen.queryByTestId('turn-changes-partial')).toBeNull();
        expect(screen.queryByText(/put back/i)).toBeNull();
        expect(listTurnChanges).toHaveBeenCalledTimes(2);
    });
});

(Platform.OS === 'web' ? describe.skip : describe)('Undo this turn, asking first', () => {
    afterEach(() => useLocaleStore.getState().setLocale(null));

    const file = (path: string, change: 'edited' | 'created' | 'deleted') => ({ path, change, tool: null });
    async function ask(files: Turn['files']) {
        const client = createFakeClient({ turnChanges: { s1: [{ ...turn, files }] } });
        await render(
            <QueryClientProvider client={new QueryClient({ defaultOptions: { queries: { retry: false } } })}>
                <GaiaClientProvider client={client}>
                    <UIProvider>
                        <TurnChanges sessionId="s1" messageId={7} />
                    </UIProvider>
                </GaiaClientProvider>
            </QueryClientProvider>,
        );
        await fireEvent.press(await screen.findByTestId('turn-changes-undo'));
        return client;
    }

    it('lists the files by what happens to them, five a group, and counts them on the button', async () => {
        const edited = Array.from({ length: 7 }, (_, i) => file(`/w/e${i}.txt`, 'edited'));
        const client = await ask([...edited, file('/w/gone.txt', 'deleted')]);
        const group = within(screen.getByTestId('turn-changes-group-edited'));
        group.getByText(t('turnUndo.group.edited'));
        group.getByText(isolate('e4.txt', 'ltr'));
        expect(group.queryByText(isolate('e5.txt', 'ltr'))).toBeNull();
        group.getByText('+2 more');
        within(screen.getByTestId('turn-changes-group-deleted')).getByText(isolate('gone.txt', 'ltr'));
        expect(screen.queryByTestId('turn-changes-group-created')).toBeNull();
        screen.getByRole('button', { name: 'Put back 8 files' });
        expect(client.undone).toEqual([]);
    });

    it('opens the review from "+N more" and undoes nothing', async () => {
        const client = await ask(Array.from({ length: 6 }, (_, i) => file(`/w/n${i}.txt`, 'created')));
        await fireEvent.press(screen.getByTestId('turn-changes-more-created'));
        await screen.findByText(t('mobileApp.changes.reviewTitle'));
        expect(screen.queryByTestId('turn-changes-ask')).toBeNull();
        expect(client.undone).toEqual([]);
    });

    it('tells two files of one name apart', async () => {
        await ask([file('/w/2025/q3.md', 'edited'), file('/w/2026/q3.md', 'created')]);
        screen.getByLabelText('2025/q3.md');
        screen.getByLabelText('2026/q3.md');
    });

    it('lists files that look the same once, with their number, and counts every file', async () => {
        const alike = file('[a home folder]/Documents/budget.csv', 'edited');
        await ask([file('/w/a.txt', 'edited'), alike, alike, ...Array.from({ length: 4 }, (_, i) => file(`/w/e${i}.txt`, 'edited')), { ...alike, change: 'created' }]);
        const group = within(screen.getByTestId('turn-changes-group-edited'));
        expect(group.getAllByText(/budget\.csv/)).toHaveLength(1);
        group.getByLabelText('budget.csv (2 files)');
        // Five lines stand for six files.
        group.getByText('+1 more');
        group.getByText(isolate('e2.txt', 'ltr'));
        within(screen.getByTestId('turn-changes-group-created')).getByLabelText('budget.csv');
        screen.getByText(t.plural('mobileApp.changes.confirm', 8));
        screen.getByRole('button', { name: 'Put back 8 files' });
    });

    it.each([
        ['en', 'ltr', '(2\u00a0files)'],
        ['ar', 'rtl', '(\u0645\u0644\u0641\u0627\u0646)'],
    ] as const)('reads the name before its number in %s, and keeps the number on one line', async (locale, direction, number) => {
        useLocaleStore.getState().setLocale(locale);
        const alike = file('[a home folder]/Documents/budget.csv', 'edited');
        await ask([alike, alike]);
        const name = within(screen.getByTestId('turn-changes-group-edited')).getByText(/budget\.csv/);
        expect(StyleSheet.flatten(name.props.style).writingDirection).toBe(direction);
        expect(name).toHaveTextContent(`${isolate('budget.csv', 'ltr')} \u2068${number}\u2069`, { normalizer: (text) => text });
    });

    it('lets file names and their folders grow with the text', async () => {
        await ask([file('/w/2025/q3.md', 'edited'), file('/w/2026/q3.md', 'created')]);
        for (const text of [...screen.getAllByText(/q3\.md/), screen.getByText(/2025/)]) {
            expect(text.props.maxFontSizeMultiplier).toBeUndefined();
        }
    });

    it('wraps a name wider than a line and never cuts it', async () => {
        const long = 'a-very-long-quarterly-report-name-edited-by-hand.txt';
        await ask([file(`/w/${long}`, 'edited'), file('/w/trip-plan.md', 'edited')]);
        const group = within(screen.getByTestId('turn-changes-group-edited'));
        await fireEvent(screen.getByLabelText(long).parent!.parent!, 'layout', { nativeEvent: { layout: { width: 200 } } });
        const name = group.getByText(/a-very-long/);
        expect(name.props.numberOfLines).toBeUndefined();
        expect(name).toHaveTextContent(isolate(long, 'ltr'));
        // A name that fits has no place to break.
        group.getByText(isolate('trip\u2011plan.md', 'ltr'));
    });

    it.each([
        [1, 'إعادة ملف واحد'],
        [2, 'إعادة ملفين'],
        [3, 'إعادة 3 ملفات'],
        [11, 'إعادة 11 ملفًا'],
    ])('words the button for %i files in Arabic', async (n, phrase) => {
        useLocaleStore.getState().setLocale('ar');
        await ask(Array.from({ length: n }, (_, i) => file(`/w/a${i}.txt`, 'edited')));
        expect(screen.getByTestId('turn-changes-confirm')).toHaveTextContent(new RegExp(phrase));
    });
});

(Platform.OS === 'web' ? describe.skip : describe)('Incomplete turn notice', () => {
    afterEach(() => useLocaleStore.getState().setLocale(null));

    it("keeps the PC's descriptions in the LTR detail, out of the Arabic message", async () => {
        useLocaleStore.getState().setLocale('ar');
        const incomplete: Turn = {
            ...turn,
            files: [],
            incomplete: true,
            untracked: [
                { kind: 'run_python', detail: 'save totals to totals.csv', paths: [] },
                { kind: 'run_python', detail: 'write the chart', paths: [] },
                { kind: 'run_python', detail: 'write the chart', paths: [] },
            ],
        };
        const client = createFakeClient({ turnChanges: { s1: [incomplete] } });
        await render(
            <QueryClientProvider client={new QueryClient({ defaultOptions: { queries: { retry: false } } })}>
                <GaiaClientProvider client={client}>
                    <ThemeProvider>
                        <TurnChanges sessionId="s1" messageId={7} />
                    </ThemeProvider>
                </GaiaClientProvider>
            </QueryClientProvider>,
        );

        await fireEvent.press(await screen.findByTestId('turn-changes-untracked-chip'));
        const detail = await screen.findByText('save totals to totals.csv; write the chart \u00d72');
        expect(StyleSheet.flatten(detail.props.style)).toMatchObject({ writingDirection: 'ltr' });
        expect(screen.queryByText(/write the chart/, { exact: false })).toBe(detail);
        expect(screen.queryByText(/No description/)).toBeNull();
    });

    it('puts the English after the whole Arabic chip, not inside it', async () => {
        useLocaleStore.getState().setLocale('ar');
        const untracked = [{ kind: 'shell', detail: 'ls', paths: [] }, { kind: 'shell', detail: 'pwd', paths: [] }];
        await render(
            <QueryClientProvider client={new QueryClient({ defaultOptions: { queries: { retry: false } } })}>
                <GaiaClientProvider client={createFakeClient({ turnChanges: { s1: [{ ...turn, incomplete: true, untracked }] } })}>
                    <ThemeProvider>
                        <TurnChanges sessionId="s1" messageId={7} />
                    </ThemeProvider>
                </GaiaClientProvider>
            </QueryClientProvider>,
        );
        expect(await screen.findByTestId('turn-changes-untracked-chip')).toHaveTextContent(/^[^a-z]*\(Undo doesn't cover this: [^()]*Ran 2 commands[^()]*\)[^()]*$/);
    });

    it('folds the warning into one chip that opens to the sentence and the grouped list', async () => {
        const incomplete: Turn = {
            ...turn,
            incomplete: true,
            untracked: [
                { kind: 'shell', detail: 'rm -rf build', paths: [] },
                { kind: 'shell', detail: 'ls', paths: [] },
            ],
        };
        await render(
            <QueryClientProvider client={new QueryClient({ defaultOptions: { queries: { retry: false } } })}>
                <GaiaClientProvider client={createFakeClient({ turnChanges: { s1: [incomplete] } })}>
                    <ThemeProvider>
                        <TurnChanges sessionId="s1" messageId={7} />
                    </ThemeProvider>
                </GaiaClientProvider>
            </QueryClientProvider>,
        );
        await screen.findByText(/Undo doesn't cover/);
        expect(screen.queryByText(/Undo only restores files/)).toBeNull();
        await fireEvent.press(screen.getByTestId('turn-changes-untracked-chip'));
        expect(await screen.findByText(/Undo only restores files/)).toBeTruthy();
        expect(screen.getByText(/rm -rf build/)).toBeTruthy();
    });
});
